import { format } from 'node:util';
import { SETTINGS } from '../config/settings.js';

const MAX_LOG_ENTRIES = 500;
const logBuffer = [];
let nextLogId = 1;
let installed = false;

/**
 * Mengembalikan string waktu lokal sesuai timezone konfigurasi (WIB)
 * @returns {string}
 */
export function getTimestamp() {
  const now = new Date();
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: SETTINGS.schedule.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).format(now);
}

function pushEntry(level, args) {
  const message = format(...args);
  const entry = {
    id: nextLogId++,
    level,
    timestamp: `${getTimestamp()} WIB`,
    isoTime: new Date().toISOString(),
    message,
  };
  logBuffer.push(entry);
  if (logBuffer.length > MAX_LOG_ENTRIES) {
    logBuffer.shift();
  }
  return entry;
}

/**
 * Memasang hook pada console.log, console.warn, console.error agar semua log
 * memiliki prefix waktu WIB sekaligus masuk ke ring buffer untuk Web Dashboard.
 */
export function installLogger() {
  if (installed) return;
  installed = true;

  const rawLog = console.log.bind(console);
  const rawWarn = console.warn.bind(console);
  const rawError = console.error.bind(console);

  console.log = (...args) => {
    const entry = pushEntry('info', args);
    rawLog(`[${entry.timestamp}]`, ...args);
  };

  console.warn = (...args) => {
    const entry = pushEntry('warn', args);
    rawWarn(`[${entry.timestamp}]`, ...args);
  };

  console.error = (...args) => {
    const entry = pushEntry('error', args);
    rawError(`[${entry.timestamp}]`, ...args);
  };
}

/**
 * Mengambil log terbaru dari memori
 * @param {object} [options]
 * @param {number} [options.limit=200]
 * @param {number} [options.sinceId=0]
 * @param {'all'|'info'|'warn'|'error'} [options.level='all']
 * @returns {Array<{id: number, level: string, timestamp: string, isoTime: string, message: string}>}
 */
export function getRecentLogs({ limit = 200, sinceId = 0, level = 'all' } = {}) {
  const safeLimit = Math.min(Math.max(1, Number(limit) || 200), MAX_LOG_ENTRIES);
  let filtered = logBuffer;

  if (sinceId > 0) {
    filtered = filtered.filter((entry) => entry.id > sinceId);
  }
  if (level && level !== 'all') {
    filtered = filtered.filter((entry) => entry.level === level);
  }

  return filtered.slice(-safeLimit);
}
