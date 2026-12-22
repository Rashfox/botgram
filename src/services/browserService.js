import { chromium } from 'playwright-extra';
import stealthPlugin from 'puppeteer-extra-plugin-stealth';
import fs from 'fs';
import path from 'path';
import { SETTINGS } from '../config/settings.js';

// Pasang plugin stealth ke Playwright Chromium
chromium.use(stealthPlugin());

/**
 * Helper untuk memberikan jeda acak dalam rentang min dan max ms
 * @param {number} min 
 * @param {number} max 
 * @returns {Promise<void>}
 */
export async function randomDelay(min = 1000, max = 3000) {
  const ms = Math.floor(Math.random() * (max - min + 1)) + min;
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Mengetik secara natural seperti manusia dengan jeda acak per karakter
 * @param {import('playwright').Page} page 
 * @param {string} selector 
 * @param {string} text 
 */
export async function humanType(page, selector, text) {
  await page.waitForSelector(selector, { state: 'visible', timeout: 15000 });
  await page.click(selector);
  await randomDelay(300, 700);

  for (const char of text) {
    await page.keyboard.type(char, { delay: Math.floor(Math.random() * 80) + 40 });
    
    // Sesekali berikan jeda sedikit lebih lama di tanda baca atau spasi
    if (char === ' ' && Math.random() < 0.2) {
      await randomDelay(200, 500);
    } else if ((char === '.' || char === ',' || char === '?') && Math.random() < 0.5) {
      await randomDelay(300, 800);
    }
  }
  await randomDelay(500, 1200);
}

/**
 * Melakukan simulasi scroll layaknya manusia dengan akselerasi halus
 * @param {import('playwright').Page} page 
 * @param {number} distance Jarak scroll vertikal dalam pixel
 */
export async function humanScroll(page, distance = 400) {
  const steps = 10;
  const stepDistance = distance / steps;
  
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(0, stepDistance);
    await randomDelay(60, 150);
  }
  await randomDelay(1000, 2500);
}

/**
 * Menangkap screenshot saat terjadi kegagalan selector untuk keperluan debugging
 * @param {import('playwright').Page} page 
 * @param {string} errorPrefix 
 * @returns {Promise<string>}
 */
export async function captureErrorScreenshot(page, errorPrefix = 'error') {
  try {
    const logsDir = path.resolve('./logs');
    if (!fs.existsSync(logsDir)) {
      fs.mkdirSync(logsDir, { recursive: true });
    }
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const screenshotPath = path.join(logsDir, `${errorPrefix}_${timestamp}.png`);
    await page.screenshot({ path: screenshotPath, fullPage: true });
    console.warn(`[BrowserService] Screenshot error disimpan di: ${screenshotPath}`);
    return screenshotPath;
  } catch (err) {
    console.error('[BrowserService] Gagal mengambil screenshot error:', err.message);
    return null;
  }
}

/**
 * Memeriksa apakah executable browser Playwright tersedia untuk akun OS saat ini.
 * @returns {{executablePath: string|null, exists: boolean, browsersPathEnv: string|null, hint: string|null}}
 */
export function getBrowserDiagnostics() {
  let executablePath = null;
  let exists = false;
  let hint = null;

  try {
    executablePath = chromium.executablePath();
    exists = Boolean(executablePath && fs.existsSync(executablePath));
    if (!exists) {
      hint = executablePath?.includes('systemprofile')
        ? 'Proses berjalan sebagai akun SYSTEM. Set PLAYWRIGHT_BROWSERS_PATH ke folder ms-playwright user Anda (mis. C:\\Users\\<user>\\AppData\\Local\\ms-playwright) lalu restart service.'
        : 'Executable Chromium Playwright tidak ditemukan. Jalankan "npx playwright install chromium" atau periksa PLAYWRIGHT_BROWSERS_PATH.';
    }
  } catch (err) {
    hint = `Gagal memeriksa executable Playwright: ${err.message}`;
  }

  return {
    executablePath,
    exists,
    browsersPathEnv: process.env.PLAYWRIGHT_BROWSERS_PATH || null,
    hint,
  };
}

/**
 * Membuka browser dengan konfigurasi anti-deteksi dan session storageState
 * @param {boolean} [headlessOverride]
 * @returns {Promise<{browser: import('playwright').Browser, context: import('playwright').BrowserContext, page: import('playwright').Page}>}
 */
export async function createBrowser(headlessOverride) {
  const isHeadless = headlessOverride !== undefined ? headlessOverride : SETTINGS.browser.headless;
  const sessionFile = path.resolve(SETTINGS.browser.sessionPath);

  const diagnostics = getBrowserDiagnostics();
  if (!diagnostics.exists && diagnostics.hint) {
    console.warn(`[BrowserService] ${diagnostics.hint}`);
  }

  const browser = await chromium.launch({
    headless: isHeadless,
    args: [
      '--disable-blink-features=AutomationControlled',
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-infobars',
      '--window-size=1366,768',
      '--start-maximized',
      '--lang=id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7'
    ]
  });

  const contextOptions = {
    viewport: SETTINGS.browser.viewport,
    userAgent: SETTINGS.browser.userAgent,
    locale: 'id-ID',
    timezoneId: 'Asia/Jakarta',
  };

  // Muat session cookies / storageState jika sudah tersimpan
  if (fs.existsSync(sessionFile)) {
    contextOptions.storageState = sessionFile;
    console.log('[BrowserService] Sesi tersimpan ditemukan, memuat storageState...');
  } else {
    console.log('[BrowserService] Tidak ada file session.json. Silakan login terlebih dahulu.');
  }

  const context = await browser.newContext(contextOptions);

  // Hindari indikator webdriver lewat inisialisasi script tambahan
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', {
      get: () => undefined,
    });
  });

  const page = await context.newPage();
  return { browser, context, page };
}

/**
 * Menyimpan session saat ini ke file session.json
 * @param {import('playwright').BrowserContext} context 
 */
export async function saveSession(context) {
  const sessionPath = path.resolve(SETTINGS.browser.sessionPath);
  await context.storageState({ path: sessionPath });
  console.log(`[BrowserService] Sesi berhasil disimpan ke ${sessionPath}`);
}
