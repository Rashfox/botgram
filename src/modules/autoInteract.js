import { SETTINGS } from '../config/settings.js';
import {
  getDailyActionCount,
  logAction,
  isCommentReplied,
  markCommentReplied,
  getPostInteraction,
  recordPostInteraction
} from '../database/db.js';
import { generateReply } from '../services/aiService.js';
import {
  createBrowser,
  humanType,
  humanScroll,
  randomDelay,
  captureErrorScreenshot,
  saveSession
} from '../services/browserService.js';

// Kumpulan selector Instagram Web untuk modul interaksi
export const INTERACT_SELECTORS = {
  // Profil & Postingan Sendiri
  navProfile: 'a[href*="/"][role="link"]:has(img[alt*="profile picture"]), a[href*="/"][role="link"]:has(svg[aria-label="Profile"])',
  userPostThumbnail: 'article a[href*="/p/"]',
  
  // Dialog/Modal Postingan
  postModal: 'div[role="dialog"]',
  postCaptionText: 'div[role="dialog"] h1, div[role="dialog"] span._a9vm, div[role="dialog"] ul li div span',
  
  // Komentar
  commentItem: 'div[role="dialog"] ul li[role="menuitem"], div[role="dialog"] ul > div > li, div[role="dialog"] ul li:has(button:has-text("Reply")), div[role="dialog"] ul li:has(button:has-text("Balas"))',
  commentAuthor: 'h3, a[role="link"]',
  commentBody: 'span[dir="auto"], span._a9vm',
  replyButton: 'button:has-text("Reply"), button:has-text("Balas")',
  commentInput: 'div[role="dialog"] form textarea[placeholder*="comment"], div[role="dialog"] form textarea[placeholder*="komentar"], div[role="dialog"] textarea',
  commentSubmitBtn: 'div[role="dialog"] form button[type="submit"], div[role="dialog"] form div[role="button"]:has-text("Post")',
  
  // Like Button
  likeButtonSvg: 'div[role="dialog"] span svg[aria-label="Like"], div[role="dialog"] span svg[aria-label="Suka"]',
  unlikeButtonSvg: 'div[role="dialog"] span svg[aria-label="Unlike"], div[role="dialog"] span svg[aria-label="Batal Suka"]',

  // Tombol Close Modal
  closeModalSvg: 'svg[aria-label="Close"], svg[aria-label="Tutup"]'
};

/**
 * Membalas komentar baru yang masuk pada postingan sendiri
 * @param {import('playwright').Page} page 
 */
export async function replyToOwnPosts(page) {
  console.log('[AutoInteract] Memeriksa komentar baru pada postingan sendiri...');
  const currentCommentCount = getDailyActionCount('comment_reply') + getDailyActionCount('comment_outbound');
  if (currentCommentCount >= SETTINGS.limits.maxCommentsPerDay) {
    console.log('[AutoInteract] Kuota komentar harian tercapai. Melewati pembalasan komentar.');
    return;
  }

  try {
    // 1. Kunjungi halaman profile
    await page.goto('https://www.instagram.com/', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await randomDelay(2000, 3000);

    const profileNav = await page.$(INTERACT_SELECTORS.navProfile);
    if (profileNav) {
      await profileNav.click();
    } else {
      // Alternatif: klik langsung avatar atau buka profile
      console.log('[AutoInteract] Mencari link profil langsung...');
      await page.goto('https://www.instagram.com/', { waitUntil: 'domcontentloaded' });
    }
    await randomDelay(3000, 5000);

    // Ambil 3 postingan terbaru milik sendiri
    const postLinks = await page.$$eval(INTERACT_SELECTORS.userPostThumbnail, (elements) => {
      return elements.slice(0, 3).map((el) => el.getAttribute('href')).filter(Boolean);
    });

    if (postLinks.length === 0) {
      console.log('[AutoInteract] Belum ada postingan di profil sendiri.');
      return;
    }

    for (const postHref of postLinks) {
      const fullUrl = postHref.startsWith('http') ? postHref : `https://www.instagram.com${postHref}`;
      const postIdMatch = postHref.match(/\/p\/([^/]+)/);
      const postId = postIdMatch ? postIdMatch[1] : postHref;

      console.log(`[AutoInteract] Membuka postingan: ${fullUrl}`);
      await page.goto(fullUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await randomDelay(2500, 4000);

      // Ambil caption postingan sebagai konteks
      const caption = await page.evaluate((selector) => {
        const el = document.querySelector(selector);
        return el ? el.innerText.trim() : 'Dunia Fantasi Eldoria';
      }, INTERACT_SELECTORS.postCaptionText);

      // Cari elemen-elemen komentar
      const commentElements = await page.$$(INTERACT_SELECTORS.commentItem);
      console.log(`[AutoInteract] Ditemukan ${commentElements.length} baris komentar.`);

      for (const commentEl of commentElements.slice(0, 5)) {
        if (getDailyActionCount('comment_reply') + getDailyActionCount('comment_outbound') >= SETTINGS.limits.maxCommentsPerDay) {
          console.log('[AutoInteract] Kuota komentar harian tercapai di tengah proses.');
          return;
        }

        const commentData = await commentEl.evaluate((node) => {
          const authorEl = node.querySelector('h3, a[role="link"]');
          const textEl = node.querySelector('span[dir="auto"], span._a9vm');
          return {
            author: authorEl ? authorEl.innerText.trim() : 'unknown',
            text: textEl ? textEl.innerText.trim() : ''
          };
        });

        if (!commentData.text || commentData.text.length < 2) continue;

        // Buat ID unik komentar dari hash teks & author
        const commentId = `${postId}_${commentData.author}_${commentData.text.slice(0, 25).replace(/\s+/g, '_')}`;

        if (isCommentReplied(commentId)) {
          continue; // Sudah pernah dibalas sebelumnya
        }

        console.log(`[AutoInteract] Menemukan komentar baru dari @${commentData.author}: "${commentData.text}"`);

        // Buat balasan via AI
        const replyText = await generateReply(caption, commentData.text);
        console.log(`[AutoInteract] Jawaban AI: "${replyText}"`);

        // Klik tombol Reply jika ada, atau ketik langsung di textarea
        const replyBtn = await commentEl.$(INTERACT_SELECTORS.replyButton);
        if (replyBtn) {
          await replyBtn.click();
          await randomDelay(800, 1500);
        }

        const commentInput = await page.$(INTERACT_SELECTORS.commentInput);
        if (commentInput) {
          await commentInput.click();
          await randomDelay(500, 1000);
          await humanType(page, INTERACT_SELECTORS.commentInput, `@${commentData.author} ${replyText}`);
          await randomDelay(1000, 2000);

          const submitBtn = await page.$(INTERACT_SELECTORS.commentSubmitBtn);
          if (submitBtn) {
            await submitBtn.click();
            await randomDelay(3000, 5000);
            markCommentReplied(commentId, postId, commentData.author, commentData.text, replyText);
            console.log(`[AutoInteract] Komentar @${commentData.author} berhasil dibalas.`);
          }
        }
      }
    }
  } catch (err) {
    console.error(`[AutoInteract] Gagal saat membalas komentar sendiri: ${err.message}`);
    await captureErrorScreenshot(page, 'reply_own_posts_err');
  }
}

/**
 * Menjelajah hashtag target, me-like, dan memberikan komentar relevan
 * @param {import('playwright').Page} page 
 */
export async function exploreAndInteract(page) {
  console.log('[AutoInteract] Menjalankan eksplorasi hashtag...');

  const dailyLikes = getDailyActionCount('like');
  const dailyComments = getDailyActionCount('comment_reply') + getDailyActionCount('comment_outbound');

  if (dailyLikes >= SETTINGS.limits.maxLikesPerDay && dailyComments >= SETTINGS.limits.maxCommentsPerDay) {
    console.log('[AutoInteract] Batas harian like dan komentar sudah penuh. Melewati eksplorasi.');
    return;
  }

  // Pilih 1 hashtag acak dari daftar target
  const randomHashtag = SETTINGS.targetHashtags[Math.floor(Math.random() * SETTINGS.targetHashtags.length)];
  const hashtagUrl = `https://www.instagram.com/explore/tags/${randomHashtag}/`;

  console.log(`[AutoInteract] Membuka hashtag: #${randomHashtag} (${hashtagUrl})`);
  try {
    await page.goto(hashtagUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await randomDelay(3000, 5000);

    // Scroll sedikit agar feed memuat beberapa postingan
    await humanScroll(page, 500);
    await randomDelay(2000, 4000);

    // Ambil link-link postingan di feed hashtag
    const postHrefs = await page.$$eval('article a[href*="/p/"]', (anchors) => {
      return anchors.map((a) => a.getAttribute('href')).filter(Boolean);
    });

    if (postHrefs.length === 0) {
      console.log(`[AutoInteract] Tidak ditemukan postingan pada #${randomHashtag}.`);
      return;
    }

    // Ambil 2-3 postingan secara acak
    const selectedHrefs = postHrefs
      .sort(() => 0.5 - Math.random())
      .slice(0, Math.floor(Math.random() * 2) + 2); // 2 atau 3 post

    for (const href of selectedHrefs) {
      const postIdMatch = href.match(/\/p\/([^/]+)/);
      const postId = postIdMatch ? postIdMatch[1] : href;

      const interactionState = getPostInteraction(postId);
      if (interactionState && (interactionState.liked || interactionState.commented)) {
        console.log(`[AutoInteract] Postingan ${postId} sudah pernah diinteraksikan. Melewati.`);
        continue;
      }

      const fullUrl = `https://www.instagram.com/p/${postId}/`;
      console.log(`[AutoInteract] Mengunjungi post: ${fullUrl}`);
      await page.goto(fullUrl, { waitUntil: 'domcontentloaded', timeout: 35000 });
      await randomDelay(2500, 4500);

      // Scroll sedikit di dalam postingan seolah membaca
      await humanScroll(page, 200);
      await randomDelay(1500, 3000);

      // 1. Aksi LIKE (jika kuota masih ada)
      let didLike = false;
      const currentLikes = getDailyActionCount('like');
      if (currentLikes < SETTINGS.limits.maxLikesPerDay) {
        // Cari SVG tombol Like
        const likeSvg = await page.$(INTERACT_SELECTORS.likeButtonSvg);
        if (likeSvg) {
          // Klik parent button dari SVG
          const likeButton = await likeSvg.evaluateHandle((svg) => svg.closest('button') || svg);
          await likeButton.click();
          didLike = true;
          logAction('like', postId, { hashtag: randomHashtag });
          console.log(`[AutoInteract] Memberi Like pada postingan ${postId} (${currentLikes + 1}/${SETTINGS.limits.maxLikesPerDay})`);
          await randomDelay(2000, 4000);
        } else {
          console.log('[AutoInteract] Tombol like tidak ditemukan atau postingan sudah pernah di-like sebelumnya.');
        }
      }

      // 2. Aksi KOMENTAR OUTBOUND (jika kuota masih ada dan acak 50% peluang)
      let didComment = false;
      const currentComments = getDailyActionCount('comment_reply') + getDailyActionCount('comment_outbound');
      if (currentComments < SETTINGS.limits.maxCommentsPerDay && Math.random() < 0.6) {
        // Ambil caption postingan
        const postCaption = await page.evaluate((selector) => {
          const el = document.querySelector(selector);
          return el ? el.innerText.trim() : '';
        }, INTERACT_SELECTORS.postCaptionText);

        if (postCaption && postCaption.length > 5) {
          console.log(`[AutoInteract] Menyiapkan komentar santai untuk postingan ${postId}...`);
          const generatedComment = await generateReply(postCaption, 'Keren karyanya!');
          
          const commentBox = await page.$(INTERACT_SELECTORS.commentInput);
          if (commentBox) {
            await commentBox.click();
            await randomDelay(800, 1500);
            await humanType(page, INTERACT_SELECTORS.commentInput, generatedComment);
            await randomDelay(1500, 2500);

            const submitBtn = await page.$(INTERACT_SELECTORS.commentSubmitBtn);
            if (submitBtn) {
              await submitBtn.click();
              await randomDelay(3000, 5000);
              didComment = true;
              logAction('comment_outbound', postId, { hashtag: randomHashtag, comment: generatedComment });
              console.log(`[AutoInteract] Komentar outbound berhasil dikirim: "${generatedComment}"`);
            }
          }
        }
      }

      // Catat ke DB agar tidak duplikasi
      recordPostInteraction(postId, randomHashtag, didLike, didComment);
      await randomDelay(3000, 6000);
    }
  } catch (err) {
    console.error(`[AutoInteract] Terjadi kesalahan saat eksplorasi #${randomHashtag}: ${err.message}`);
    await captureErrorScreenshot(page, `explore_${randomHashtag}_err`);
  }
}

/**
 * Orchestrator untuk menjalankan seluruh siklus interaksi
 */
export async function runAutoInteract() {
  let browserInstance = null;
  try {
    console.log('[AutoInteract] Memulai siklus interaksi...');
    browserInstance = await createBrowser();
    const { page, context } = browserInstance;

    // Balas komentar yang masuk
    await replyToOwnPosts(page);

    // Eksplorasi hashtag dan interaksi acak
    await exploreAndInteract(page);

    await saveSession(context);
    console.log('[AutoInteract] Siklus interaksi selesai dengan sukses.');
  } catch (err) {
    console.error(`[AutoInteract] Siklus interaksi gagal: ${err.message}`);
    if (browserInstance?.page) {
      await captureErrorScreenshot(browserInstance.page, 'autointreact_fatal_err');
    }
  } finally {
    if (browserInstance?.browser) {
      try {
        await browserInstance.browser.close();
      } catch (closeErr) {
        console.error('[AutoInteract] Gagal menutup browser:', closeErr.message);
      }
    }
  }
}
