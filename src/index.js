import cron from 'node-cron';
import { SETTINGS } from './config/settings.js';
import { runAutoPost } from './modules/autoPost.js';
import { runAutoInteract } from './modules/autoInteract.js';
import { randomDelay } from './services/browserService.js';

/**
 * Mengecek apakah waktu saat ini berada dalam rentang jam aktif bot (08:00 - 22:00 WIB)
 * @returns {boolean}
 */
function isWithinActiveHours() {
  const now = new Date();
  // Konversi waktu ke jam sesuai timezone (Asia/Jakarta)
  const formatter = new Intl.DateTimeFormat('id-ID', {
    timeZone: SETTINGS.schedule.timezone,
    hour: 'numeric',
    hour12: false
  });
  const currentHour = parseInt(formatter.format(now), 10);
  const isActive = currentHour >= SETTINGS.schedule.startHour && currentHour < SETTINGS.schedule.endHour;
  
  return isActive;
}

/**
 * Menghitung jeda acak jitter dalam milidetik (misal 5 hingga 25 menit)
 * @param {number} minMinutes 
 * @param {number} maxMinutes 
 * @returns {Promise<void>}
 */
async function randomJitterDelay(minMinutes = 5, maxMinutes = 20) {
  const minMs = minMinutes * 60 * 1000;
  const maxMs = maxMinutes * 60 * 1000;
  const jitter = Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs;
  console.log(`[Scheduler] Menerapkan random jitter delay selama ${Math.round(jitter / 1000 / 60)} menit agar pola tidak kaku...`);
  await new Promise((resolve) => setTimeout(resolve, jitter));
}

/**
 * Menjalankan tugas posting dengan pengecekan jam aktif dan jitter acak
 */
async function schedulePostTask() {
  if (!isWithinActiveHours()) {
    console.log('[Scheduler] Di luar jam aktif WIB (08:00 - 22:00). Melewati jadwal posting.');
    return;
  }

  // Terapkan random jitter delay 3 - 15 menit
  await randomJitterDelay(3, 15);

  try {
    console.log('[Scheduler] Menjalankan siklus posting otomatis...');
    await runAutoPost();
  } catch (err) {
    console.error('[Scheduler] Error pada siklus posting:', err.message);
  }
}

/**
 * Menjalankan tugas interaksi dengan pengecekan jam aktif dan jitter acak
 */
async function scheduleInteractTask() {
  if (!isWithinActiveHours()) {
    console.log('[Scheduler] Di luar jam aktif WIB (08:00 - 22:00). Melewati jadwal interaksi.');
    return;
  }

  // Terapkan random jitter delay 2 - 10 menit
  await randomJitterDelay(2, 10);

  try {
    console.log('[Scheduler] Menjalankan siklus interaksi otomatis...');
    await runAutoInteract();
  } catch (err) {
    console.error('[Scheduler] Error pada siklus interaksi:', err.message);
  }
}

/**
 * Titik masuk utama aplikasi (Orchestrator)
 */
function startBot() {
  console.log('====================================================');
  console.log('  NIOGRAM - INSTAGRAM FANTASY EXPERIMENT BOT        ');
  console.log('====================================================');
  console.log(`Zona Waktu: ${SETTINGS.schedule.timezone}`);
  console.log(`Jam Aktif : ${SETTINGS.schedule.startHour}:00 - ${SETTINGS.schedule.endHour}:00 WIB`);
  console.log(`Batas Post: ${SETTINGS.limits.maxPostsPerDay}/hari`);
  console.log(`Batas Like: ${SETTINGS.limits.maxLikesPerDay}/hari`);
  console.log(`Batas Komen: ${SETTINGS.limits.maxCommentsPerDay}/hari\n`);

  // Jadwal Posting: 2x sehari (pukul 10:00 dan 18:00 WIB)
  cron.schedule('0 10,18 * * *', () => {
    console.log('[Scheduler] Memicu pemicu posting harian...');
    schedulePostTask();
  }, {
    timezone: SETTINGS.schedule.timezone
  });

  // Jadwal Interaksi: Setiap 60 menit (08:00 - 22:00) yang digabungkan dengan jitter
  cron.schedule('0 8-22 * * *', () => {
    console.log('[Scheduler] Memicu pemicu interaksi berkala...');
    scheduleInteractTask();
  }, {
    timezone: SETTINGS.schedule.timezone
  });

  console.log('[Scheduler] Cron job berhasil didaftarkan.');
  console.log('[Scheduler] Menunggu pemicu waktu atau menjalankan pemeriksaan awal...');

  // Eksekusi uji coba interaksi pertama kali saat aplikasi dinyalakan jika berada di jam aktif
  if (isWithinActiveHours()) {
    console.log('[Startup] Berada di dalam jam aktif. Memulai siklus interaksi awal dalam 15 detik...');
    setTimeout(async () => {
      try {
        await scheduleInteractTask();
      } catch (e) {
        console.error('[Startup] Terjadi error pada interaksi awal:', e.message);
      }
    }, 15000);
  } else {
    console.log('[Startup] Saat ini di luar jam operasional. Bot akan tertidur hingga jam 08:00 WIB.');
  }
}

// Penanganan sinyal keluar dan uncaught exception agar proses tertutup rapi
process.on('SIGINT', () => {
  console.log('\n[Process] Menangkap sinyal SIGINT. Menghentikan bot dengan aman...');
  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log('\n[Process] Menangkap sinyal SIGTERM. Menghentikan bot dengan aman...');
  process.exit(0);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('[Process] Unhandled Rejection pada:', promise, 'alasan:', reason);
});

startBot();
