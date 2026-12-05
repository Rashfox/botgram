import cron from 'node-cron';
import { SETTINGS } from './config/settings.js';
import { runAutoPost } from './modules/autoPost.js';
import { runAutoInteract } from './modules/autoInteract.js';

/**
 * Mengembalikan string waktu lokal sesuai timezone konfigurasi (WIB)
 * @returns {string}
 */
function getTimestamp() {
  const now = new Date();
  const formatted = new Intl.DateTimeFormat('sv-SE', {
    timeZone: SETTINGS.schedule.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).format(now);
  return `[${formatted} WIB]`;
}

// Pasang prefix jam WIB otomatis ke semua console.log, console.warn, console.error
const rawLog = console.log.bind(console);
const rawWarn = console.warn.bind(console);
const rawError = console.error.bind(console);

console.log = (...args) => rawLog(getTimestamp(), ...args);
console.warn = (...args) => rawWarn(getTimestamp(), ...args);
console.error = (...args) => rawError(getTimestamp(), ...args);

let isTaskRunning = false;

/**
 * Mengecek apakah waktu saat ini berada dalam rentang jam aktif bot (08:00 - 22:00 WIB)
 * @returns {boolean}
 */
function isWithinActiveHours() {
  const now = new Date();
  const formatter = new Intl.DateTimeFormat('id-ID', {
    timeZone: SETTINGS.schedule.timezone,
    hour: 'numeric',
    hour12: false
  });
  const currentHour = parseInt(formatter.format(now), 10);
  return currentHour >= SETTINGS.schedule.startHour && currentHour < SETTINGS.schedule.endHour;
}

/**
 * Menghitung jeda acak jitter dalam milidetik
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
 * @param {boolean} skipJitter Jika true, langsung eksekusi tanpa menunggu jitter
 */
async function schedulePostTask(skipJitter = false) {
  if (!isWithinActiveHours()) {
    console.log('[Scheduler] Di luar jam aktif WIB (08:00 - 22:00). Melewati jadwal posting.');
    return;
  }

  if (!skipJitter) {
    await randomJitterDelay(3, 15);
  }

  if (isTaskRunning) {
    console.log('[Scheduler] Tugas lain sedang berjalan. Melewati pemicu posting kali ini.');
    return;
  }

  isTaskRunning = true;
  try {
    console.log('[Scheduler] Menjalankan siklus posting otomatis...');
    await runAutoPost();
  } catch (err) {
    console.error('[Scheduler] Error pada siklus posting:', err.message);
  } finally {
    isTaskRunning = false;
  }
}

/**
 * Menjalankan tugas interaksi dengan pengecekan jam aktif dan jitter acak
 * @param {boolean} skipJitter Jika true, langsung eksekusi tanpa menunggu jitter
 */
async function scheduleInteractTask(skipJitter = false) {
  if (!isWithinActiveHours()) {
    console.log('[Scheduler] Di luar jam aktif WIB (08:00 - 22:00). Melewati jadwal interaksi.');
    return;
  }

  if (!skipJitter) {
    await randomJitterDelay(2, 10);
  }

  if (isTaskRunning) {
    console.log('[Scheduler] Tugas lain sedang berjalan. Melewati pemicu interaksi kali ini.');
    return;
  }

  isTaskRunning = true;
  try {
    console.log('[Scheduler] Menjalankan siklus interaksi otomatis...');
    await runAutoInteract();
  } catch (err) {
    console.error('[Scheduler] Error pada siklus interaksi:', err.message);
  } finally {
    isTaskRunning = false;
  }
}

/**
 * Titik masuk utama aplikasi (Orchestrator)
 */
async function startBot() {
  console.log('====================================================');
  console.log('  NIOGRAM | OTOMASI INSTAGRAM                       ');
  console.log('====================================================');
  console.log(`Zona waktu     : ${SETTINGS.schedule.timezone}`);
  console.log(`Jam operasional: ${SETTINGS.schedule.startHour}:00-${SETTINGS.schedule.endHour}:00 WIB`);
  console.log('Kuota harian   :');
  console.log(`  - Postingan  : ${SETTINGS.limits.maxPostsPerDay}`);
  console.log(`  - Like       : ${SETTINGS.limits.maxLikesPerDay}`);
  console.log(`  - Komentar   : ${SETTINGS.limits.maxCommentsPerDay}`);

  // Jadwal Posting: 2x sehari (pukul 10:00 dan 18:00 WIB)
  cron.schedule('0 10,18 * * *', () => {
    console.log('[Scheduler] Jadwal posting harian aktif.');
    schedulePostTask(false);
  }, {
    timezone: SETTINGS.schedule.timezone
  });

  // Jadwal Interaksi: Setiap 60 menit (08:00 - 22:00) yang digabungkan dengan jitter
  cron.schedule('0 8-22 * * *', () => {
    console.log('[Scheduler] Jadwal interaksi berkala aktif.');
    scheduleInteractTask(false);
  }, {
    timezone: SETTINGS.schedule.timezone
  });

  console.log('[Scheduler] Cron job berhasil didaftarkan.');

  // Langsung generate & post lalu lanjut interaksi saat `npm start` jika dalam jam aktif
  if (isWithinActiveHours()) {
    console.log('[Startup] Berada di dalam jam aktif. Langsung menjalankan generate & auto-post...');
    await schedulePostTask(true);
    console.log('[Startup] Melanjutkan ke siklus interaksi awal...');
    await scheduleInteractTask(true);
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
