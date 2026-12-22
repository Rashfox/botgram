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
  // Tombol Create / Post di sidebar navigasi (Instagram kini menampilkan ikon "Post" langsung di sidebar)
  navCreateButton: 'a[href="#"][role="link"]:has(svg[aria-label="Post"]), a[href="#"][role="link"]:has(svg[aria-label="Postingan"]), a[href="#"][role="link"]:has(svg[aria-label="New post"]), a[href="#"][role="link"]:has(svg[aria-label="Buat"]), a[href="#"][role="link"]:has(svg[aria-label="Create"]), [aria-label="New post"], [aria-label="Postingan baru"], [aria-label="Create"], [aria-label="Buat"], [title="New post"], [title="Create"], svg[aria-label="New post"], svg[aria-label="Postingan baru"], svg[aria-label="Create"], svg[aria-label="Buat"], svg[aria-label="Post"], svg[aria-label="Postingan"], a[href="/create/select/"], a[href*="/create/"]',
  dismissNotificationsButton: 'button:has-text("Not Now"), div[role="button"]:has-text("Not Now"), button:has-text("Nanti"), div[role="button"]:has-text("Nanti")',
  createOptionPost: '[role="menu"] button:text-is("Post"), [role="menu"] [role="menuitem"]:text-is("Post"), [role="menu"] [role="button"]:text-is("Post"), [role="menu"] a:text-is("Post"), [role="menu"] button:text-is("Postingan"), [role="menu"] [role="menuitem"]:text-is("Postingan"), [role="menu"] [role="button"]:text-is("Postingan"), [role="menu"] a:text-is("Postingan"), [role="dialog"] button:text-is("Post"), [role="dialog"] [role="menuitem"]:text-is("Post"), [role="dialog"] [role="button"]:text-is("Post")',
  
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
  successIndicator: 'text=/Your post has been shared|Postingan Anda telah dibagikan/i',
  
  // Tombol tutup modal dialog setelah selesai
  closeModalButton: 'svg[aria-label="Close"], svg[aria-label="Tutup"]'
};

export async function prepareInstagramImage(page, imagePath) {
  const extension = path.extname(imagePath).toLowerCase();
  const mimeType = extension === '.png' ? 'image/png' : 'image/jpeg';
  const sourceDataUrl = `data:${mimeType};base64,${fs.readFileSync(imagePath).toString('base64')}`;
  const prepared = await page.evaluate(async ({ dataUrl, outputMimeType }) => {
    const image = new Image();
    image.src = dataUrl;
    await image.decode();

    const width = image.naturalWidth;
    const height = image.naturalHeight;
    const aspectRatio = width / height;
    const minAspectRatio = 4 / 5;
    const maxAspectRatio = 1.91;

    if (aspectRatio >= minAspectRatio && aspectRatio <= maxAspectRatio) {
      return { width, height, padded: false };
    }

    const canvasWidth = aspectRatio < minAspectRatio
      ? Math.ceil(height * minAspectRatio)
      : width;
    const canvasHeight = aspectRatio > maxAspectRatio
      ? Math.ceil(width / maxAspectRatio)
      : height;
    const canvas = document.createElement('canvas');
    canvas.width = canvasWidth;
    canvas.height = canvasHeight;
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('Canvas tidak dapat dibuat untuk menyiapkan gambar Instagram.');
    }

    context.fillStyle = '#171717';
    context.fillRect(0, 0, canvasWidth, canvasHeight);

    const backgroundScale = Math.max(canvasWidth / width, canvasHeight / height);
    const backgroundWidth = width * backgroundScale;
    const backgroundHeight = height * backgroundScale;
    context.save();
    context.filter = 'blur(36px)';
    context.drawImage(
      image,
      (canvasWidth - backgroundWidth) / 2,
      (canvasHeight - backgroundHeight) / 2,
      backgroundWidth,
      backgroundHeight
    );
    context.restore();

    context.drawImage(image, (canvasWidth - width) / 2, (canvasHeight - height) / 2, width, height);
    const outputDataUrl = outputMimeType === 'image/jpeg'
      ? canvas.toDataURL(outputMimeType, 0.95)
      : canvas.toDataURL(outputMimeType);

    return { width, height, canvasWidth, canvasHeight, padded: true, outputDataUrl };
  }, { dataUrl: sourceDataUrl, outputMimeType: mimeType });

  if (!prepared.padded) {
    return { filePath: imagePath, ...prepared };
  }

  const outputPath = path.join(
    path.dirname(imagePath),
    `${path.parse(imagePath).name}_fit${extension}`
  );
  const base64Data = prepared.outputDataUrl.slice(prepared.outputDataUrl.indexOf(',') + 1);
  fs.writeFileSync(outputPath, Buffer.from(base64Data, 'base64'));
  return { filePath: outputPath, ...prepared };
}

/**
 * Menjalankan otomatisasi repost gambar SFW ke Instagram Web
 * @returns {Promise<boolean>}
 */
export async function runAutoPost() {
  console.log('[AutoPost] Memeriksa kuota harian postingan...');
  const postCount = getDailyActionCount('post');
  const postsRemaining = Math.max(0, SETTINGS.limits.maxPostsPerDay - postCount);
  console.log(`[Kuota] Posting tersisa hari ini: ${postsRemaining}/${SETTINGS.limits.maxPostsPerDay}.`);
  if (postCount >= SETTINGS.limits.maxPostsPerDay) {
    console.log('[AutoPost] Kuota posting hari ini sudah habis. Siklus dilewati.');
    return false;
  }

  let browserInstance = null;
  let downloadedImagePath = null;
  let preparedImagePath = null;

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
    const preparedImage = await prepareInstagramImage(page, downloadedImagePath);
    if (preparedImage.padded) {
      preparedImagePath = preparedImage.filePath;
      console.log(`[AutoPost] Gambar asli ${preparedImage.width}x${preparedImage.height} dipertahankan utuh pada kanvas ${preparedImage.canvasWidth}x${preparedImage.canvasHeight} dengan latar blur.`);
    } else {
      console.log(`[AutoPost] Rasio gambar asli ${preparedImage.width}x${preparedImage.height} didukung Instagram; tidak perlu padding.`);
    }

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

    console.log('[AutoPost] 3. Mencari tombol Create / Post...');
    const createName = /create|new post|buat|postingan baru/i;
    const directSidebarPostLocator = page.locator(
      'a[href="#"][role="link"]:has(svg[aria-label="Post"]), a[href="#"][role="link"]:has(svg[aria-label="Postingan"])'
    );
    const createButtonCandidates = [
      { kind: 'direct_post', locator: directSidebarPostLocator },
      { kind: 'create', locator: page.getByRole('link', { name: createName }) },
      { kind: 'create', locator: page.getByRole('button', { name: createName }) },
      { kind: 'create', locator: page.locator(POST_SELECTORS.navCreateButton) },
      { kind: 'create', locator: page.getByText('Create', { exact: true }) },
      { kind: 'create', locator: page.getByText('Buat', { exact: true }) }
    ];
    let createButton = null;
    let createButtonKind = null;
    for (const candidate of createButtonCandidates) {
      const visibleCandidate = candidate.locator.first();
      if (await visibleCandidate.count() > 0 && await visibleCandidate.isVisible()) {
        createButton = visibleCandidate;
        createButtonKind = candidate.kind;
        break;
      }
    }

    if (!createButton) {
      await captureErrorScreenshot(page, 'navCreateButton_not_found');
      throw new Error('Tombol Create/Post di navigasi Instagram tidak ditemukan.');
    }
    console.log(`[AutoPost] Tombol navigasi ditemukan (${createButtonKind}), mengklik...`);
    await createButton.click();
    await randomDelay(2000, 3000);

    const absoluteImagePath = path.resolve(preparedImage.filePath);
    let fileChooserFromPost = null;

    // Jika memakai tombol "Create" lama, Instagram mungkin membuka submenu sebelum composer.
    // Jika memakai tombol sidebar "Post" baru, dialog composer langsung terbuka sehingga jangan re-klik link "Post" di sidebar.
    const menuScope = page.locator('[role="menu"], [role="dialog"]');
    const postOptionCandidates = createButtonKind === 'direct_post'
      ? []
      : [
          { source: 'menuitem', locator: page.getByRole('menuitem', { name: /^(post|postingan)$/i }) },
          { source: 'menu button', locator: menuScope.getByRole('button', { name: /^(post|postingan)$/i }) },
          { source: 'menu link', locator: menuScope.getByRole('link', { name: /^(post|postingan)$/i }) },
          { source: 'menu text Post', locator: menuScope.getByText('Post', { exact: true }) },
          { source: 'menu text Postingan', locator: menuScope.getByText('Postingan', { exact: true }) },
          { source: 'exact CSS', locator: page.locator(POST_SELECTORS.createOptionPost) }
        ];
    const mediaInputOrButton = page.locator(
      `div[role="dialog"] ${POST_SELECTORS.fileInput}, div[role="dialog"] button:has-text("Select from computer"), div[role="dialog"] button:has-text("Pilih dari komputer"), ${POST_SELECTORS.fileInput}, ${POST_SELECTORS.selectFromComputerBtn}`
    ).first();
    const findVisiblePostOption = async () => {
      for (const candidate of postOptionCandidates) {
        const visibleCandidate = candidate.locator.first();
        if (await visibleCandidate.count() > 0 && await visibleCandidate.isVisible()) {
          return { locator: visibleCandidate, source: candidate.source };
        }
      }
      return null;
    };

    let postOption = await findVisiblePostOption();
    if (!postOption) {
      try {
        await Promise.any([
          ...postOptionCandidates.map((candidate) =>
            candidate.locator.first().waitFor({ state: 'visible', timeout: 20000 })
          ),
          mediaInputOrButton.waitFor({ state: 'attached', timeout: 20000 })
        ]);
      } catch (entryError) {
        if (!(entryError instanceof AggregateError)) {
          throw entryError;
        }
        await captureErrorScreenshot(page, 'post_composer_not_ready');
        throw new Error('Instagram tidak menampilkan menu Post atau pemilih media setelah 20 detik.');
      }
      postOption = await findVisiblePostOption();
    }

    if (postOption) {
      console.log(`[AutoPost] Memilih opsi Post melalui ${postOption.source}...`);
      const captureFileChooser = (fileChooser) => {
        fileChooserFromPost = fileChooser;
      };
      page.once('filechooser', captureFileChooser);
      try {
        await postOption.locator.click();
        await randomDelay(1500, 2500);
      } finally {
        page.off('filechooser', captureFileChooser);
      }
      if (fileChooserFromPost) {
        console.log('[AutoPost] Opsi Post langsung membuka pemilih media.');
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
    console.log('[AutoPost] Memastikan gambar sudah dimuat di composer...');
    await page.waitForSelector(POST_SELECTORS.nextButton, { state: 'visible', timeout: 30000 });
    await randomDelay(1000, 2000);

    console.log('[AutoPost] 5. Menekan tombol Next (Crop/Filter)...');
    console.log('[AutoPost] Memastikan seluruh gambar tetap terlihat...');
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
    const shareNetworkIssues = new Set();
    const isInstagramUploadRequest = (urlString) => {
      const url = new URL(urlString);
      return url.hostname === 'rupload.facebook.com' ||
        (url.hostname.endsWith('instagram.com') && /\/api\/|\/graphql\/query/i.test(url.pathname));
    };
    const onShareRequestFailed = (request) => {
      if (isInstagramUploadRequest(request.url())) {
        shareNetworkIssues.add(
          `${request.method()} ${new URL(request.url()).pathname}: ${request.failure()?.errorText || 'request failed'}`
        );
      }
    };
    const onShareResponse = (response) => {
      if (response.status() >= 400 && isInstagramUploadRequest(response.url())) {
        shareNetworkIssues.add(`${response.status()} ${new URL(response.url()).pathname}`);
      }
    };

    page.on('requestfailed', onShareRequestFailed);
    page.on('response', onShareResponse);
    try {
      await shareBtn.click();
      console.log('[AutoPost] Menunggu konfirmasi dari Instagram...');
      await page.waitForSelector(POST_SELECTORS.successIndicator, { state: 'visible', timeout: 60000 });
    } catch (confirmationError) {
      if (confirmationError.name !== 'TimeoutError') {
        throw confirmationError;
      }
      const networkDetail = shareNetworkIssues.size
        ? ` Diagnostik upload: ${[...shareNetworkIssues].join('; ')}.`
        : ' Tidak ditemukan respons gagal dari endpoint upload Instagram.';
      throw new Error(`Instagram tidak menampilkan konfirmasi dalam 60 detik; modal masih mungkin memproses upload. Post tidak dicatat sebagai berhasil.${networkDetail}`);
    } finally {
      page.off('requestfailed', onShareRequestFailed);
      page.off('response', onShareResponse);
    }

    // Catat ke database
    logAction('post', String(postData.image.id), {
      artist: postData.artistName,
      source: postData.image.source,
      caption: postData.caption
    });
    const updatedPostCount = getDailyActionCount('post');
    console.log(`[AutoPost] Postingan berhasil dikonfirmasi. Sisa kuota hari ini: ${Math.max(0, SETTINGS.limits.maxPostsPerDay - updatedPostCount)}/${SETTINGS.limits.maxPostsPerDay}.`);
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
    for (const temporaryPath of new Set([downloadedImagePath, preparedImagePath])) {
      if (!temporaryPath || !fs.existsSync(temporaryPath)) continue;
      try {
        fs.unlinkSync(temporaryPath);
        console.log(`[AutoPost] File sementara dihapus: ${temporaryPath}`);
      } catch (delErr) {
        console.warn(`[AutoPost] Gagal menghapus file temp ${temporaryPath}: ${delErr.message}`);
      }
    }
  }
}
