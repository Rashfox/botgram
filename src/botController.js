import fs from 'fs';
import path from 'path';
import cron from 'node-cron';
import { SETTINGS } from './config/settings.js';
import { getDashboardStats } from './database/db.js';
import { runAutoPost } from './modules/autoPost.js';
import { runAutoInteract } from './modules/autoInteract.js';
import { getBrowserDiagnostics } from './services/browserService.js';

let isTaskRunning = false;
let activeTask = null; // null | 'post' | 'interact'
let activeTaskStartedAt = null;
let schedulerRunning = false;
let scheduledJobs = [];
let pendingJitterTimers = new Set();
let lastRun = null;
let lastError = null;
const startedAt = new Date().toISOString();

/**
 * Mengecek apakah waktu saat ini berada dalam rentang jam aktif bot (WIB)
 * @returns {boolean}
 */
export function isWithinActiveHours() {
  const now = new Date();
  const formatter = new Intl.DateTimeFormat('id-ID', {
    timeZone: SETTINGS.schedule.timezone,
    hour: 'numeric',
    hour12: false,
  });
  const currentHour = parseInt(formatter.format(now), 10);
  return currentHour >= SETTINGS.schedule.startHour && currentHour < SETTINGS.schedule.endHour;
}

/**
 * Menghitung jeda acak jitter dalam milidetik (dibatalkan jika scheduler dihentikan)
 * @param {number} minMinutes
 * @param {number} maxMinutes
 * @returns {Promise<boolean>} true jika selesai menunggu, false jika dibatalkan
 */
function randomJitterDelay(minMinutes = 5, maxMinutes = 20) {
  const minMs = minMinutes * 60 * 1000;
  const maxMs = maxMinutes * 60 * 1000;
  const jitter = Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs;
  console.log(`[Scheduler] Menerapkan random jitter delay selama ${Math.round(jitter / 1000 / 60)} menit agar pola tidak kaku...`);

  return new Promise((resolve) => {
    const entry = { timer: null, resolve };
    entry.timer = setTimeout(() => {
      pendingJitterTimers.delete(entry);
      resolve(true);
    }, jitter);
    pendingJitterTimers.add(entry);
  });
}

function clearPendingJitterTimers() {
  for (const entry of pendingJitterTimers) {
    clearTimeout(entry.timer);
    entry.resolve(false);
  }
  pendingJitterTimers.clear();
}

/**
 * Menjalankan satu siklus tugas dengan mutex agar tidak bertabrakan
 * @param {'post'|'interact'} taskName
 * @param {'manual'|'scheduled'} trigger
 * @returns {Promise<{started: boolean, reason?: string, success?: boolean}>}
 */
async function executeTask(taskName, trigger) {
  if (isTaskRunning) {
    return {
      started: false,
      reason: `Tugas "${activeTask}" sedang berjalan. Tunggu sampai selesai.`,
    };
  }

  isTaskRunning = true;
  activeTask = taskName;
  activeTaskStartedAt = new Date().toISOString();
  const label = taskName === 'post' ? 'posting' : 'interaksi';

  try {
    console.log(`[Controller] Menjalankan siklus ${label} (${trigger})...`);
    const result = taskName === 'post' ? await runAutoPost() : await runAutoInteract();
    const success = result !== false;
    lastRun = {
      task: taskName,
      trigger,
      success,
      finishedAt: new Date().toISOString(),
    };
    if (success) {
      lastError = null;
    }
    return { started: true, success };
  } catch (err) {
    lastRun = {
      task: taskName,
      trigger,
      success: false,
      finishedAt: new Date().toISOString(),
    };
    lastError = {
      task: taskName,
      message: err.message,
      occurredAt: new Date().toISOString(),
    };
    console.error(`[Controller] Error pada siklus ${label}:`, err.message);
    return { started: true, success: false, reason: err.message };
  } finally {
    isTaskRunning = false;
    activeTask = null;
    activeTaskStartedAt = null;
  }
}

async function schedulePostTask() {
  if (!schedulerRunning) return;
  if (!isWithinActiveHours()) {
    console.log(`[Scheduler] Di luar jam aktif WIB (${SETTINGS.schedule.startHour}:00 - ${SETTINGS.schedule.endHour}:00). Melewati jadwal posting.`);
    return;
  }

  const completed = await randomJitterDelay(3, 15);
  if (!completed || !schedulerRunning) return;

  if (isTaskRunning) {
    console.log('[Scheduler] Tugas lain sedang berjalan. Melewati pemicu posting kali ini.');
    return;
  }

  await executeTask('post', 'scheduled');
}

async function scheduleInteractTask() {
  if (!schedulerRunning) return;
  if (!isWithinActiveHours()) {
    console.log(`[Scheduler] Di luar jam aktif WIB (${SETTINGS.schedule.startHour}:00 - ${SETTINGS.schedule.endHour}:00). Melewati jadwal interaksi.`);
    return;
  }

  const completed = await randomJitterDelay(2, 10);
  if (!completed || !schedulerRunning) return;

  if (isTaskRunning) {
    console.log('[Scheduler] Tugas lain sedang berjalan. Melewati pemicu interaksi kali ini.');
    return;
  }

  await executeTask('interact', 'scheduled');
}

/**
 * Mengaktifkan cron scheduler bot
 * @returns {{changed: boolean, schedulerRunning: boolean}}
 */
export function startScheduler() {
  if (schedulerRunning) {
    return { changed: false, schedulerRunning: true };
  }

  console.log('====================================================');
  console.log('  NIOGRAM | OTOMASI INSTAGRAM                       ');
  console.log('====================================================');
  console.log(`Zona waktu     : ${SETTINGS.schedule.timezone}`);
  console.log(`Jam operasional: ${SETTINGS.schedule.startHour}:00-${SETTINGS.schedule.endHour}:00 WIB`);
  console.log('Kuota harian   :');
  console.log(`  - Postingan  : ${SETTINGS.limits.maxPostsPerDay}`);
  console.log(`  - Like       : ${SETTINGS.limits.maxLikesPerDay}`);
  console.log(`  - Komentar   : ${SETTINGS.limits.maxCommentsPerDay}`);

  const postJob = cron.schedule(
    '0 10,18 * * *',
    () => {
      console.log('[Scheduler] Jadwal posting harian aktif.');
      schedulePostTask();
    },
    { timezone: SETTINGS.schedule.timezone }
  );

  const interactJob = cron.schedule(
    '0 8-22 * * *',
    () => {
      console.log('[Scheduler] Jadwal interaksi berkala aktif.');
      scheduleInteractTask();
    },
    { timezone: SETTINGS.schedule.timezone }
  );

  scheduledJobs = [postJob, interactJob];
  schedulerRunning = true;
  console.log('[Scheduler] Cron job berhasil didaftarkan. Menunggu jadwal berikutnya.');

  return { changed: true, schedulerRunning: true };
}

/**
 * Menghentikan cron scheduler dan membatalkan timer jitter yang masih menunggu
 * @returns {{changed: boolean, schedulerRunning: boolean}}
 */
export function stopScheduler() {
  if (!schedulerRunning && scheduledJobs.length === 0) {
    return { changed: false, schedulerRunning: false };
  }

  for (const job of scheduledJobs) {
    job.stop();
  }
  scheduledJobs = [];
  clearPendingJitterTimers();
  schedulerRunning = false;
  console.log('[Scheduler] Cron job dihentikan. Bot dalam mode siaga.');

  return { changed: true, schedulerRunning: false };
}

/**
 * Memicu tugas posting manual secara asinkron di background
 * @returns {{accepted: boolean, reason?: string}}
 */
export function triggerPostNow() {
  if (isTaskRunning) {
    return {
      accepted: false,
      reason: `Tugas "${activeTask}" sedang berjalan. Tunggu sampai selesai.`,
    };
  }
  void executeTask('post', 'manual');
  return { accepted: true };
}

/**
 * Memicu tugas interaksi manual secara asinkron di background
 * @returns {{accepted: boolean, reason?: string}}
 */
export function triggerInteractNow() {
  if (isTaskRunning) {
    return {
      accepted: false,
      reason: `Tugas "${activeTask}" sedang berjalan. Tunggu sampai selesai.`,
    };
  }
  void executeTask('interact', 'manual');
  return { accepted: true };
}

/**
 * Mengambil metadata file session.json tanpa membocorkan cookie/token
 */
function getSessionInfo() {
  const sessionPath = path.resolve(SETTINGS.browser.sessionPath);
  if (!fs.existsSync(sessionPath)) {
    return { exists: false, updatedAt: null, sizeBytes: 0 };
  }
  const stat = fs.statSync(sessionPath);
  return {
    exists: true,
    updatedAt: stat.mtime.toISOString(),
    sizeBytes: stat.size,
  };
}

/**
 * Mengembalikan snapshot status lengkap untuk Web Dashboard
 */
export function getBotStatus() {
  const stats = getDashboardStats();
  const browser = getBrowserDiagnostics();
  const session = getSessionInfo();

  let state = 'idle';
  if (isTaskRunning) {
    state = 'running';
  } else if (schedulerRunning) {
    state = 'scheduled';
  }

  return {
    state,
    schedulerRunning,
    isTaskRunning,
    activeTask,
    activeTaskStartedAt,
    pendingJitterCount: pendingJitterTimers.size,
    startedAt,
    uptimeSeconds: Math.floor(process.uptime()),
    withinActiveHours: isWithinActiveHours(),
    schedule: {
      timezone: SETTINGS.schedule.timezone,
      startHour: SETTINGS.schedule.startHour,
      endHour: SETTINGS.schedule.endHour,
      postCron: '0 10,18 * * *',
      interactCron: '0 8-22 * * *',
      postLabel: '10:00 & 18:00 WIB (+ jitter 3–15 menit)',
      interactLabel: 'Setiap jam 08:00–22:00 WIB (+ jitter 2–10 menit)',
    },
    limits: {
      maxPostsPerDay: SETTINGS.limits.maxPostsPerDay,
      maxLikesPerDay: SETTINGS.limits.maxLikesPerDay,
      maxCommentsPerDay: SETTINGS.limits.maxCommentsPerDay,
      commentProbability: SETTINGS.limits.commentProbability,
    },
    stats,
    session,
    browser,
    profile: {
      username: SETTINGS.profile.username,
      url: SETTINGS.profile.url,
    },
    lastRun,
    lastError,
  };
}
