import readline from 'readline';
import { createBrowser, saveSession, randomDelay } from './services/browserService.js';

/**
 * Script pembantu untuk login manual pertama kali.
 * Membuka browser non-headless (GUI) sehingga user dapat memasukkan username, password,
 * serta menyelesaikan verifikasi 2FA atau Captcha jika diminta.
 */
async function loginHelper() {
  console.log('========================================================');
  console.log('       INSTAGRAM MANUAL LOGIN HELPER (SESSION SAVER)    ');
  console.log('========================================================');
  console.log('Membuka browser Chromium non-headless...');

  // Buka browser dengan mode terlihat (headless: false)
  const { browser, context, page } = await createBrowser(false);

  try {
    console.log('Mengarahkan ke https://www.instagram.com/accounts/login/ ...');
    await page.goto('https://www.instagram.com/accounts/login/', { waitUntil: 'domcontentloaded' });

    console.log('\n[PETUNJUK]:');
    console.log('1. Silakan masukkan username dan password Anda di jendela browser yang terbuka.');
    console.log('2. Selesaikan verifikasi 2FA atau Captcha jika muncul.');
    console.log('3. Pastikan Anda sudah sampai di halaman beranda (Feed) Instagram.');
    console.log('4. Setelah berhasil masuk ke feed, kembali ke terminal ini dan tekan tombol [ENTER] untuk menyimpan sesi.\n');

    // Tunggu penekanan ENTER di terminal
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout
    });

    await new Promise((resolve) => {
      rl.question('Tekan [ENTER] jika Anda sudah berhasil login di browser...', () => {
        rl.close();
        resolve();
      });
    });

    console.log('\nMenyimpan status sesi (cookies, local storage)...');
    await randomDelay(2000, 3000);
    await saveSession(context);

    console.log('✅ Sesi berhasil disimpan ke session.json!');
    console.log('Sekarang Anda dapat menjalankan bot secara otomatis dengan `npm start`.\n');
  } catch (err) {
    console.error('Terjadi kesalahan selama proses login helper:', err.message);
  } finally {
    console.log('Menutup browser...');
    await browser.close();
    process.exit(0);
  }
}

loginHelper();
