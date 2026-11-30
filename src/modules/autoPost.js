import fs from 'fs';
import path from 'path';
import { SETTINGS } from '../config/settings.js';
import { getDailyActionCount, logAction } from '../database/db.js';
import { generateFantasyPost, generateImage } from '../services/aiService.js';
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
  navCreateButton: 'svg[aria-label="New post"], svg[aria-label="Postingan baru"], svg[aria-label="Create"], svg[aria-label="Buat"], a[href="#"][role="link"]:has(svg[aria-label="New post"]), a[href="#"][role="link"]:has(svg[aria-label="Buat"]), a[href="/create/select/"]',
  createOptionPost: 'button:has-text("Post"), span:has-text("Post"), div[role="menuitem"]:has-text("Post"), button:has-text("Postingan"), span:has-text("Postingan")',
  
  // Input file tersembunyi untuk memilih file media
  fileInput: 'input[type="file"][accept*="image"], input[type="file"]',
  selectFromComputerBtn: 'button:has-text("Select from computer"), button:has-text("Pilih dari komputer")',
  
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
 * Menjalankan otomatisasi posting gambar fantasi ke Instagram Web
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
    console.log('[AutoPost] 1. Meng-generate konsep postingan fantasi dari AI...');
    const postData = await generateFantasyPost();
    console.log(`[AutoPost] Konsep dibuat: "${postData.concept}"`);

    console.log('[AutoPost] 2. Meng-generate gambar melalui AI Image Generator...');
    downloadedImagePath = await generateImage(postData.imagePrompt);

    if (!fs.existsSync(downloadedImagePath)) {
      throw new Error(`File gambar tidak ditemukan di ${downloadedImagePath}`);
    }

    console.log('[AutoPost] 3. Meluncurkan browser...');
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

    console.log('[AutoPost] 4. Mencari tombol Create...');
    let createButton = await page.$(POST_SELECTORS.navCreateButton);
    if (!createButton) {
      // Fallback selector navigasi samping
      createButton = await page.$('a[href="/create/select/"], div:has-text("Create"), span:has-text("Buat")');
    }

    if (!createButton) {
      await captureErrorScreenshot(page, 'navCreateButton_not_found');
      throw new Error('Tombol Create di navigasi Instagram tidak ditemukan.');
    }
    await createButton.click();
    await randomDelay(2000, 3000);

    // Jika muncul menu pilihan (Post vs Story/Reel)
    const postOption = await page.$(POST_SELECTORS.createOptionPost);
    if (postOption) {
      await postOption.click();
      await randomDelay(1500, 2500);
    }

    console.log('[AutoPost] 5. Mengunggah gambar...');
    // Tunggu modal muncul atau cari tombol "Select from computer" jika input file belum di-render
    const absoluteImagePath = path.resolve(downloadedImagePath);
    
    // Pastikan input file ditemukan
    let fileInput = await page.$(POST_SELECTORS.fileInput);
    if (!fileInput) {
      console.log('[AutoPost] Input file belum langsung terlihat, memeriksa tombol Select from computer...');
      const selectBtn = await page.$(POST_SELECTORS.selectFromComputerBtn);
      if (selectBtn) {
        const [fileChooser] = await Promise.all([
          page.waitForEvent('filechooser', { timeout: 15000 }),
          selectBtn.click()
        ]);
        await fileChooser.setFiles(absoluteImagePath);
        console.log('[AutoPost] File berhasil diset melalui filechooser.');
      } else {
        fileInput = await page.waitForSelector(POST_SELECTORS.fileInput, { timeout: 20000 });
        await fileInput.setInputFiles(absoluteImagePath);
      }
    } else {
      await fileInput.setInputFiles(absoluteImagePath);
    }
    await randomDelay(3000, 5000);

    console.log('[AutoPost] 6. Menekan tombol Next (Crop/Filter)...');
    // Tekan Next untuk tahap pemotongan (Crop)
    const nextBtn1 = await page.waitForSelector(POST_SELECTORS.nextButton, { state: 'visible', timeout: 15000 });
    await nextBtn1.click();
    await randomDelay(2000, 3500);

    // Tekan Next kedua untuk tahap filter & penyesuaian
    const nextBtn2 = await page.waitForSelector(POST_SELECTORS.nextButton, { state: 'visible', timeout: 15000 });
    await nextBtn2.click();
    await randomDelay(2000, 3500);

    console.log('[AutoPost] 7. Menuliskan caption dengan pengetikan manusiawi...');
    const captionElement = await page.waitForSelector(POST_SELECTORS.captionInput, { state: 'visible', timeout: 15000 });
    await captionElement.click();
    await randomDelay(500, 1000);
    await humanType(page, POST_SELECTORS.captionInput, postData.caption);
    await randomDelay(1500, 3000);

    console.log('[AutoPost] 8. Mengklik tombol Share...');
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
    logAction('post', null, { concept: postData.concept, caption: postData.caption });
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
