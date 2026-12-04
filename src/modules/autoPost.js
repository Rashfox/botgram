import fs from 'fs';
import path from 'path';
import { SETTINGS } from '../config/settings.js';
import { getDailyActionCount, logAction } from '../database/db.js';
import { fetchSfwRepostImage } from '../services/aiService.js';
import {
  createBrowser,
  humanType,
  randomDelay,
  captureErrorScreenshot,
  saveSession
} from '../services/browserService.js';

// Kumpulan selector Instagram Web untuk membuat postingan baru
export const POST_SELECTORS = {
  // Tombol Create di sidebar navigasi
  navCreateButton: '[aria-label="New post"], [aria-label="Postingan baru"], [aria-label="Create"], [aria-label="Buat"], [title="New post"], [title="Create"], svg[aria-label="New post"], svg[aria-label="Postingan baru"], svg[aria-label="Create"], svg[aria-label="Buat"], a[href="#"][role="link"]:has(svg[aria-label="New post"]), a[href="#"][role="link"]:has(svg[aria-label="Buat"]), a[href="/create/select/"], a[href*="/create/"]',
  dismissNotificationsButton: 'button:has-text("Not Now"), div[role="button"]:has-text("Not Now"), button:has-text("Nanti"), div[role="button"]:has-text("Nanti")',
  createOptionPost: 'button:text-is("Post"), [role="menuitem"]:text-is("Post"), [role="button"]:text-is("Post"), a:text-is("Post"), button:text-is("Postingan"), [role="menuitem"]:text-is("Postingan"), [role="button"]:text-is("Postingan"), a:text-is("Postingan")',
  
  // Input file tersembunyi untuk memilih file media
  fileInput: 'input[type="file"][accept*="image"], input[type="file"]',
  selectFromComputerBtn: 'button:has-text("Select from computer"), button:has-text("Pilih dari komputer"), div[role="button"]:has-text("Select from computer"), div[role="button"]:has-text("Pilih dari komputer")',
  
  // Tombol Next pada dialog modal pembuatan post
  nextButton: 'div[role="dialog"] button:has-text("Next"), div[role="dialog"] div[role="button"]:has-text("Next"), div[role="dialog"] button:has-text("Selanjutnya"), div[role="dialog"] div[role="button"]:has-text("Selanjutnya")',
  
  // Kolom penulisan caption (contenteditable textarea/div)
  captionInput: 'div[role="dialog"] div[aria-label="Write a caption..."], div[role="dialog"] div[aria-label="Tulis keterangan..."], div[role="dialog"] div[contenteditable="true"], div[role="dialog"] textarea[aria-label*="caption"], div[role="dialog"] textarea[aria-label*="keterangan"]',
  
  // Tombol Share final
  shareButton: 'div[role="dialog"] button:has-text("Share"), div[role="dialog"] div[role="button"]:has-text("Share"), div[role="dialog"] button:has-text("Bagikan"), div[role="dialog"] div[role="button"]:has-text("Bagikan")',
  
  // Indikator bahwa postingan telah berhasil dipublikasikan
  successIndicator: 'text="Your post has been shared.", text="Postingan Anda telah dibagikan.", img[alt*="Animated checkmark"]',
  
  // Tombol tutup modal dialog setelah selesai
  closeModalButton: 'svg[aria-label="Close"], svg[aria-label="Tutup"]'
};

/**
 * Menjalankan otomatisasi repost gambar SFW ke Instagram Web
 * @returns {Promise<boolean>}
 */
export async function runAutoPost() {
  console.log('[AutoPost] Memeriksa kuota harian postingan...');
  const postCount = getDailyActionCount('post');
  if (postCount >= SETTINGS.limits.maxPostsPerDay) {
    console.log(`[AutoPost] Kuota posting harian tercapai (${postCount}/${SETTINGS.limits.maxPostsPerDay}). Melewati eksekusi.`);
    return false;
  }

  let browserInstance = null;
  let downloadedImagePath = null;

  try {
    console.log('[AutoPost] 1. Mengambil gambar SFW populer dari Waifu.best...');
    const postData = await fetchSfwRepostImage();
    downloadedImagePath = postData.filePath;
    console.log(`[AutoPost] Gambar #${postData.image.id} dipilih dari artis "${postData.artistName}".`);

    if (!fs.existsSync(downloadedImagePath)) {
      throw new Error(`File gambar tidak ditemukan di ${downloadedImagePath}`);
    }

    console.log('[AutoPost] 2. Meluncurkan browser...');
    browserInstance = await createBrowser();
    const { page, context } = browserInstance;

    console.log('[AutoPost] Membuka Instagram...');
    await page.goto('https://www.instagram.com/', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await randomDelay(3000, 5000);

    // Cek apakah halaman meminta login atau sudah dalam keadaan logged in
    const isLoginPage = await page.$('input[name="username"]');
    if (isLoginPage) {
      throw new Error('Sesi belum terautentikasi atau kedaluwarsa. Silakan jalankan `npm run login` terlebih dahulu.');
    }

    const dismissNotificationsButton = await page.$(POST_SELECTORS.dismissNotificationsButton);
    if (dismissNotificationsButton && await dismissNotificationsButton.isVisible()) {
      console.log('[AutoPost] Menutup prompt notifikasi Instagram...');
      await dismissNotificationsButton.click();
      await randomDelay(1000, 1500);
    }

    console.log('[AutoPost] 3. Mencari tombol Create...');
    const createName = /create|new post|buat|postingan baru/i;
    const createButtonCandidates = [
      page.getByRole('link', { name: createName }),
      page.getByRole('button', { name: createName }),
      page.locator(POST_SELECTORS.navCreateButton),
      page.getByText('Create', { exact: true }),
      page.getByText('Buat', { exact: true })
    ];
    let createButton = null;
    for (const candidate of createButtonCandidates) {
      const visibleCandidate = candidate.first();
      if (await visibleCandidate.count() > 0 && await visibleCandidate.isVisible()) {
        createButton = visibleCandidate;
        break;
      }
    }

    if (!createButton) {
      await captureErrorScreenshot(page, 'navCreateButton_not_found');
      throw new Error('Tombol Create di navigasi Instagram tidak ditemukan.');
    }
    await createButton.click();
    await randomDelay(2000, 3000);

    const absoluteImagePath = path.resolve(downloadedImagePath);
    let fileChooserFromPost = null;

    // Instagram may open a menu before showing the post composer.
    const postOptionCandidates = [
      { source: 'menuitem', locator: page.getByRole('menuitem', { name: /^post$/i }) },
      { source: 'button', locator: page.getByRole('button', { name: /^post$/i }) },
      { source: 'link', locator: page.getByRole('link', { name: /^post$/i }) },
      { source: 'exact text Post', locator: page.getByText('Post', { exact: true }) },
      { source: 'exact text Postingan', locator: page.getByText('Postingan', { exact: true }) },
      { source: 'exact CSS', locator: page.locator(POST_SELECTORS.createOptionPost) }
    ];
    let postOption = null;
    let postOptionSource = '';
    for (const candidate of postOptionCandidates) {
      const visibleCandidate = candidate.locator.first();
      if (await visibleCandidate.count() > 0 && await visibleCandidate.isVisible()) {
        postOption = visibleCandidate;
        postOptionSource = candidate.source;
        break;
      }
    }

    if (postOption) {
      console.log(`[AutoPost] Memilih opsi Post melalui ${postOptionSource}...`);
      const captureFileChooser = (fileChooser) => {
        fileChooserFromPost = fileChooser;
      };
      page.once('filechooser', captureFileChooser);
      try {
        await postOption.click();
        await randomDelay(1500, 2500);
      } finally {
        page.off('filechooser', captureFileChooser);
      }
      if (fileChooserFromPost) {
        console.log('[AutoPost] Opsi Post langsung membuka pemilih media.');
      }
    } else {
      const fileInputExists = await page.locator(POST_SELECTORS.fileInput).count() > 0;
      const selectFromComputer = page.getByText('Select from computer', { exact: true }).first();
      const selectFromComputerVisible =
        await selectFromComputer.count() > 0 && await selectFromComputer.isVisible();
      if (!fileInputExists && !selectFromComputerVisible) {
        await captureErrorScreenshot(page, 'createPostOption_not_found');
        throw new Error('Menu Create terbuka, tetapi opsi Post tidak ditemukan.');
      }
    }

    console.log('[AutoPost] 4. Mengunggah gambar...');
    if (fileChooserFromPost) {
      await fileChooserFromPost.setFiles(absoluteImagePath);
      console.log('[AutoPost] File berhasil diset dari pemilih media Post.');
    } else {
      let fileInput = await page.$(POST_SELECTORS.fileInput);
      if (!fileInput) {
        console.log('[AutoPost] Input file belum langsung terlihat, memeriksa tombol Select from computer...');
        const selectButtonCandidates = [
          page.getByRole('button', { name: /select from computer|pilih dari komputer/i }),
          page.getByText('Select from computer', { exact: true }),
          page.getByText('Pilih dari komputer', { exact: true }),
          page.locator(POST_SELECTORS.selectFromComputerBtn)
        ];
        let selectBtn = null;
        for (const candidate of selectButtonCandidates) {
          const visibleCandidate = candidate.first();
          if (await visibleCandidate.count() > 0 && await visibleCandidate.isVisible()) {
            selectBtn = visibleCandidate;
            break;
          }
        }

        if (selectBtn) {
          console.log('[AutoPost] Membuka pemilih media...');
          const [fileChooser] = await Promise.all([
            page.waitForEvent('filechooser', { timeout: 15000 }),
            selectBtn.click()
          ]);
          await fileChooser.setFiles(absoluteImagePath);
          console.log('[AutoPost] File berhasil diset melalui filechooser.');
        } else {
          await captureErrorScreenshot(page, 'post_composer_not_opened');
          throw new Error('Composer Post tidak terbuka: tombol Select from computer dan input file tidak ditemukan.');
        }
      } else {
        await fileInput.setInputFiles(absoluteImagePath);
      }
    }
    await randomDelay(3000, 5000);

    console.log('[AutoPost] 5. Menekan tombol Next (Crop/Filter)...');
    console.log('[AutoPost] Memilih rasio gambar asli...');
    const aspectRatioCandidates = [
      page.getByRole('button', { name: /crop|aspect ratio/i }),
      page.locator('button[aria-label*="crop" i], button[aria-label*="aspect" i], [role="button"][aria-label*="crop" i], [role="button"][aria-label*="aspect" i], svg[aria-label*="crop" i], svg[aria-label*="aspect" i]')
    ];
    let aspectRatioButton = null;
    for (const candidate of aspectRatioCandidates) {
      const visibleCandidate = candidate.first();
      if (await visibleCandidate.count() > 0 && await visibleCandidate.isVisible()) {
        aspectRatioButton = visibleCandidate;
        break;
      }
    }

    if (!aspectRatioButton) {
      await captureErrorScreenshot(page, 'original_aspect_control_not_found');
      throw new Error('Kontrol rasio gambar tidak ditemukan; posting dibatalkan agar gambar tidak ter-crop.');
    }
    await aspectRatioButton.click();
    await randomDelay(500, 1000);

    const originalOptionCandidates = [
      page.getByRole('button', { name: /^(original|asli)$/i }),
      page.getByRole('menuitem', { name: /^(original|asli)$/i }),
      page.getByRole('radio', { name: /^(original|asli)$/i }),
      page.getByText('Original', { exact: true }),
      page.getByText('Asli', { exact: true })
    ];
    let originalOption = null;
    for (const candidate of originalOptionCandidates) {
      const visibleCandidate = candidate.first();
      if (await visibleCandidate.count() > 0 && await visibleCandidate.isVisible()) {
        originalOption = visibleCandidate;
        break;
      }
    }

    if (!originalOption) {
      await captureErrorScreenshot(page, 'original_aspect_option_not_found');
      throw new Error('Opsi rasio Original/Asli tidak ditemukan; posting dibatalkan agar gambar tidak ter-crop.');
    }
    await originalOption.click();
    await randomDelay(500, 1000);

    // Lanjutkan ke tahap filter setelah mengatur rasio ke ukuran asli.
    const nextBtn1 = await page.waitForSelector(POST_SELECTORS.nextButton, { state: 'visible', timeout: 15000 });
    await nextBtn1.click();
    await randomDelay(2000, 3500);

    // Tekan Next kedua untuk tahap filter & penyesuaian
    const nextBtn2 = await page.waitForSelector(POST_SELECTORS.nextButton, { state: 'visible', timeout: 15000 });
    await nextBtn2.click();
    await randomDelay(2000, 3500);

    console.log('[AutoPost] 6. Menuliskan caption dengan pengetikan manusiawi...');
    const captionElement = await page.waitForSelector(POST_SELECTORS.captionInput, { state: 'visible', timeout: 15000 });
    await captionElement.click();
    await randomDelay(500, 1000);
    await humanType(page, POST_SELECTORS.captionInput, postData.caption);
    await randomDelay(1500, 3000);

    console.log('[AutoPost] 7. Mengklik tombol Share...');
    const shareBtn = await page.waitForSelector(POST_SELECTORS.shareButton, { state: 'visible', timeout: 15000 });
    await shareBtn.click();

    console.log('[AutoPost] Menunggu konfirmasi upload...');
    // Tunggu pesan berhasil atau animasi centang
    try {
      await page.waitForSelector(POST_SELECTORS.successIndicator, { timeout: 60000 });
      console.log('[AutoPost] Postingan berhasil dipublikasikan!');
    } catch {
      console.log('[AutoPost] Indikator teks sukses tidak muncul, menunggu 10 detik tambahan untuk memastikan request selesai...');
      await randomDelay(10000, 12000);
    }

    // Catat ke database
    logAction('post', String(postData.image.id), {
      artist: postData.artistName,
      source: postData.image.source,
      caption: postData.caption
    });
    await saveSession(context);

    return true;
  } catch (err) {
    console.error(`[AutoPost] Terjadi kesalahan: ${err.message}`);
    if (browserInstance?.page) {
      await captureErrorScreenshot(browserInstance.page, 'autopost_failure');
    }
    return false;
  } finally {
    // Tutup browser
    if (browserInstance?.browser) {
      try {
        await browserInstance.browser.close();
      } catch (closeErr) {
        console.error('[AutoPost] Error saat menutup browser:', closeErr.message);
      }
    }

    // Hapus file sementara setelah selesai agar disk tidak penuh
    if (downloadedImagePath && fs.existsSync(downloadedImagePath)) {
      try {
        fs.unlinkSync(downloadedImagePath);
        console.log(`[AutoPost] File sementara dihapus: ${downloadedImagePath}`);
      } catch (delErr) {
        console.warn(`[AutoPost] Gagal menghapus file temp ${downloadedImagePath}: ${delErr.message}`);
      }
    }
  }
}
