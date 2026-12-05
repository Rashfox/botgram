import { createHash } from 'node:crypto';
import { SETTINGS } from '../config/settings.js';
import {
  getDailyActionCount,
  getRecentPostedHashtags,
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
  navProfile: 'a[href*="/"][role="link"]:has(img[alt*="profile picture"]), a[href*="/"][role="link"]:has(svg[aria-label="Profile"]), a[href*="/"][role="link"]:has(svg[aria-label="Profil"])',
  userPostThumbnail: 'main article a[href*="/p/"], article a[href*="/p/"]',
  
  // Teks Caption Postingan (mendukung mode halaman tunggal /p/ maupun modal)
  postCaptionText: 'article h1, article div[role="button"] + span, article span._a9vm, div[role="dialog"] h1, div[role="dialog"] span._a9vm, div[role="dialog"] ul li div span',
  
  // Komentar
  commentItem: 'article ul li[role="menuitem"], article ul > div > li, div[role="dialog"] ul li[role="menuitem"], div[role="dialog"] ul > div > li, ul li:has(button:has-text("Reply")), ul li:has(button:has-text("Balas"))',
  commentAuthor: 'h3, a[role="link"]',
  commentBody: 'span[dir="auto"], span._a9vm',
  replyButton: 'button:has-text("Reply"), button:has-text("Balas")',
  
  // Input Komentar (textarea atau contenteditable div di halaman /p/ maupun modal)
  commentInput: 'form textarea[placeholder*="comment"], form textarea[placeholder*="komentar"], textarea[aria-label*="comment"], textarea[aria-label*="komentar"], textarea',
  commentSubmitBtn: 'form button[type="submit"], form div[role="button"]:has-text("Post"), form div[role="button"]:has-text("Bagikan")',
  
  // Like Button (SVG Like yang belum di-like)
  likeButtonSvg: 'svg[aria-label="Like"], svg[aria-label="Suka"]',
  unlikeButtonSvg: 'svg[aria-label="Unlike"], svg[aria-label="Batal Suka"]',

  // Tombol Close Modal
  closeModalSvg: 'svg[aria-label="Close"], svg[aria-label="Tutup"]'
};

function getDailyCommentCount() {
  return getDailyActionCount('comment_reply') + getDailyActionCount('comment_outbound');
}

function logRemainingInteractionQuota() {
  const remainingLikes = Math.max(0, SETTINGS.limits.maxLikesPerDay - getDailyActionCount('like'));
  const remainingComments = Math.max(0, SETTINGS.limits.maxCommentsPerDay - getDailyCommentCount());
  console.log(`[Kuota] Tersisa hari ini: ${remainingLikes} like dan ${remainingComments} komentar.`);
}

/**
 * Membalas komentar baru yang masuk pada postingan sendiri
 * @param {import('playwright').Page} page 
 */
export async function replyToOwnPosts(page) {
  console.log('[AutoInteract] Memeriksa komentar baru pada postingan sendiri...');
  const currentCommentCount = getDailyCommentCount();
  if (currentCommentCount >= SETTINGS.limits.maxCommentsPerDay) {
    logRemainingInteractionQuota();
    console.log('[AutoInteract] Kuota komentar hari ini sudah habis. Balasan dilewati.');
    return;
  }

  try {
    // 1. Kunjungi Instagram feed
    await page.goto('https://www.instagram.com/', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await randomDelay(2000, 3000);

    // Cari link profil milik akun sendiri
    const profileHref = await page.evaluate(() => {
      // Cari link profile di navigation sidebar
      const navLinks = Array.from(document.querySelectorAll('a[role="link"]'));
      for (const a of navLinks) {
        const hasProfileImg = a.querySelector('img[alt*="profile picture"], img[alt*="foto profil"]');
        const hasProfileSvg = a.querySelector('svg[aria-label="Profile"], svg[aria-label="Profil"]');
        if (hasProfileImg || hasProfileSvg) {
          return a.getAttribute('href');
        }
      }
      return null;
    });

    if (profileHref) {
      const targetProfileUrl = profileHref.startsWith('http') ? profileHref : `https://www.instagram.com${profileHref}`;
      console.log(`[AutoInteract] Membuka profil sendiri: ${targetProfileUrl}`);
      await page.goto(targetProfileUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await randomDelay(3000, 4000);
    } else {
      console.log('[AutoInteract] Link profil sendiri tidak terdeteksi di navigasi. Melewati pengecekan komentar sendiri.');
      return;
    }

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
        if (getDailyCommentCount() >= SETTINGS.limits.maxCommentsPerDay) {
          logRemainingInteractionQuota();
          console.log('[AutoInteract] Kuota komentar hari ini sudah habis. Pemeriksaan dihentikan.');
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
            logRemainingInteractionQuota();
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
 * Menjelajah hashtag dari caption postingan sendiri, me-like, dan memberikan komentar relevan
 * @param {import('playwright').Page} page 
 */
export async function exploreAndInteract(page) {
  console.log('[AutoInteract] Menjalankan eksplorasi hashtag...');

  const dailyLikes = getDailyActionCount('like');
  const dailyComments = getDailyCommentCount();

  if (dailyLikes >= SETTINGS.limits.maxLikesPerDay && dailyComments >= SETTINGS.limits.maxCommentsPerDay) {
    logRemainingInteractionQuota();
    console.log('[AutoInteract] Kuota like dan komentar hari ini sudah habis. Eksplorasi dilewati.');
    return;
  }

  const postedHashtags = getRecentPostedHashtags();
  if (postedHashtags.length === 0) {
    console.log('[AutoInteract] Belum ada hashtag dari caption postingan. Melewati eksplorasi hashtag.');
    return;
  }

  // Pilih hashtag yang memang pernah dipakai pada postingan akun sendiri.
  const randomHashtag = postedHashtags[Math.floor(Math.random() * postedHashtags.length)];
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
          logRemainingInteractionQuota();
          await randomDelay(2000, 4000);
        } else {
          console.log('[AutoInteract] Tombol like tidak ditemukan atau postingan sudah pernah di-like sebelumnya.');
        }
      }

      // 2. Aksi KOMENTAR OUTBOUND (jika kuota masih ada dan sesuai probabilitas acak)
      let didComment = false;
      const currentComments = getDailyCommentCount();
      const shouldComment = Math.random() < SETTINGS.limits.commentProbability;
      
      if (currentComments < SETTINGS.limits.maxCommentsPerDay && shouldComment) {
        // Ambil caption postingan
        const postCaption = await page.evaluate((selector) => {
          const el = document.querySelector(selector);
          return el ? el.innerText.trim() : '';
        }, INTERACT_SELECTORS.postCaptionText);

        if (postCaption && postCaption.length > 5) {
          try {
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
                logRemainingInteractionQuota();
              }
            }
          } catch (commentErr) {
            console.warn(`[AutoInteract] Gagal memberi komentar (LLM atau UI): ${commentErr.message}. Cukup beri like saja.`);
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

function containsCosplayHashtag(text) {
  return /(?:^|[^\p{L}\p{N}_])#cosplay(?![\p{L}\p{N}_])/iu.test(text);
}

async function likeCosplayItem(page, postId, source) {
  if (getDailyActionCount('like') >= SETTINGS.limits.maxLikesPerDay) {
    logRemainingInteractionQuota();
    console.log('[AutoInteract] Kuota like hari ini sudah habis. Like #cosplay dilewati.');
    return false;
  }

  if (getPostInteraction(postId)?.liked) {
    console.log(`[AutoInteract] Konten ${postId} sudah pernah di-like. Melewati.`);
    return false;
  }

  const alreadyLikedSvg = await page.$(INTERACT_SELECTORS.unlikeButtonSvg);
  if (alreadyLikedSvg) {
    console.log(`[AutoInteract] Konten ${postId} sudah di-like di Instagram. Melewati.`);
    recordPostInteraction(postId, 'cosplay', true, false);
    return false;
  }

  const likeSvg = await page.$(INTERACT_SELECTORS.likeButtonSvg);
  if (!likeSvg) {
    console.log(`[AutoInteract] Tombol like tidak ditemukan untuk konten ${postId}.`);
    return false;
  }

  const likeButton = await likeSvg.evaluateHandle((svg) =>
    svg.closest('button') || svg.closest('[role="button"]') || svg
  );
  await likeButton.click();
  logAction('like', postId, { hashtag: 'cosplay', source });
  recordPostInteraction(postId, 'cosplay', true, false);
  console.log(`[AutoInteract] Like #cosplay berhasil pada ${source} (${postId}).`);
  logRemainingInteractionQuota();
  await randomDelay(2000, 4000);
  return true;
}

/**
 * Me-like konten bertagar #cosplay yang ditemukan di beranda atau Reels.
 * @param {import('playwright').Page} page
 */
export async function likeCosplayFromHomeAndReels(page) {
  if (getDailyActionCount('like') >= SETTINGS.limits.maxLikesPerDay) {
    logRemainingInteractionQuota();
    console.log('[AutoInteract] Kuota like hari ini sudah habis. Pemindaian #cosplay dilewati.');
    return;
  }

  try {
    console.log('[AutoInteract] Memeriksa beranda untuk konten #cosplay...');
    await page.goto('https://www.instagram.com/', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await randomDelay(2500, 4000);
    await humanScroll(page, 500);

    const homePosts = await page.$$eval('article', (articles) =>
      articles.slice(0, 15).map((article) => ({
        href: article.querySelector('a[href*="/p/"]')?.getAttribute('href'),
        text: article.textContent || ''
      })).filter((post) => post.href && post.text)
    );
    const cosplayPosts = homePosts.filter((post) => containsCosplayHashtag(post.text)).slice(0, 3);

    for (const post of cosplayPosts) {
      if (getDailyActionCount('like') >= SETTINGS.limits.maxLikesPerDay) break;
      const postId = post.href.match(/\/p\/([^/]+)/)?.[1];
      if (!postId) continue;

      await page.goto(`https://www.instagram.com/p/${postId}/`, {
        waitUntil: 'domcontentloaded',
        timeout: 30000
      });
      await randomDelay(2000, 3500);
      await likeCosplayItem(page, postId, 'beranda');
    }
  } catch (err) {
    console.error(`[AutoInteract] Gagal memeriksa #cosplay di beranda: ${err.message}`);
    await captureErrorScreenshot(page, 'cosplay_home_err');
  }

  if (getDailyActionCount('like') >= SETTINGS.limits.maxLikesPerDay) return;

  try {
    console.log('[AutoInteract] Memeriksa Reels untuk konten #cosplay...');
    await page.goto('https://www.instagram.com/reels/', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await randomDelay(3000, 4500);

    let previousText = '';
    for (let index = 0; index < 5; index++) {
      if (getDailyActionCount('like') >= SETTINGS.limits.maxLikesPerDay) break;
      const reelText = await page.evaluate(() =>
        document.querySelector('main')?.innerText || ''
      );
      if (!reelText || reelText === previousText) break;

      if (containsCosplayHashtag(reelText)) {
        const reelRouteId = page.url().match(/\/reels?\/([^/?]+)/)?.[1];
        const reelContext = reelText.match(/.{0,80}#cosplay.{0,80}/iu)?.[0] || reelText;
        const reelId = reelRouteId || `reel_${createHash('sha256').update(reelContext).digest('hex').slice(0, 16)}`;
        await likeCosplayItem(page, reelId, 'Reels');
      }

      previousText = reelText;
      await humanScroll(page, 600);
      await randomDelay(1500, 2500);
    }
  } catch (err) {
    console.error(`[AutoInteract] Gagal memeriksa #cosplay di Reels: ${err.message}`);
    await captureErrorScreenshot(page, 'cosplay_reels_err');
  }
}

/**
 * Orchestrator untuk menjalankan seluruh siklus interaksi
 */
export async function runAutoInteract() {
  let browserInstance = null;
  try {
    console.log('[AutoInteract] Memulai siklus interaksi...');
    logRemainingInteractionQuota();
    browserInstance = await createBrowser();
    const { page, context } = browserInstance;

    // Balas komentar yang masuk
    await replyToOwnPosts(page);

    // Eksplorasi hashtag dan interaksi acak
    await exploreAndInteract(page);

    // Like konten #cosplay yang muncul di beranda atau Reels.
    await likeCosplayFromHomeAndReels(page);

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
