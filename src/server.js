import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { SETTINGS } from './config/settings.js';
import { installLogger, getRecentLogs } from './services/logger.js';
import {
  getRecentActionLogs,
  getRecentRepliedComments,
  getRecentInteractedPosts,
} from './database/db.js';
import {
  getBotStatus,
  startScheduler,
  stopScheduler,
  triggerPostNow,
  triggerInteractNow,
} from './botController.js';

const LOGS_DIR = path.resolve('./logs');
const SCREENSHOT_NAME_REGEX = /^[a-zA-Z0-9._-]+\.(png|jpg|jpeg)$/i;

function getAllowedOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return null;

  const allowed = SETTINGS.api.corsOrigins;
  if (allowed.includes('*')) return '*';
  if (allowed.includes(origin)) return origin;

  // Izinkan subdomain github.io jika user menambahkan wildcard seperti https://*.github.io
  for (const pattern of allowed) {
    if (pattern.startsWith('https://*.') && origin.startsWith('https://')) {
      const suffix = pattern.slice('https://*'.length);
      if (origin.endsWith(suffix)) return origin;
    }
  }
  return null;
}

function setCorsHeaders(req, res) {
  const allowedOrigin = getAllowedOrigin(req);
  if (allowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Max-Age', '86400');
}

function sendJson(req, res, statusCode, payload) {
  setCorsHeaders(req, res);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function isAuthorized(req) {
  const token = SETTINGS.api.token;
  if (!token) return true;
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) return false;
  return authHeader.slice(7).trim() === token;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    const maxBytes = 64 * 1024;

    req.on('data', (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        reject(new Error('Body terlalu besar.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8')));
      } catch {
        reject(new Error('Format JSON tidak valid.'));
      }
    });

    req.on('error', reject);
  });
}

function readFileTail(filePath, maxLines = 150) {
  if (!fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, 'utf-8');
  const lines = raw.split(/\r?\n/).filter(Boolean);
  return lines.slice(-maxLines);
}

function listScreenshots() {
  if (!fs.existsSync(LOGS_DIR)) return [];
  return fs
    .readdirSync(LOGS_DIR)
    .filter((name) => SCREENSHOT_NAME_REGEX.test(name))
    .map((name) => {
      const fullPath = path.join(LOGS_DIR, name);
      const stat = fs.statSync(fullPath);
      return {
        name,
        sizeBytes: stat.size,
        updatedAt: stat.mtime.toISOString(),
      };
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 50);
}

/**
 * Menangani semua request HTTP ke Control API
 */
async function handleRequest(req, res) {
  setCorsHeaders(req, res);

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname;

  if (req.method === 'GET' && pathname === '/api/health') {
    return sendJson(req, res, 200, {
      ok: true,
      service: 'niogram-control-api',
      authRequired: Boolean(SETTINGS.api.token),
      timestamp: new Date().toISOString(),
    });
  }

  if (pathname.startsWith('/api/') && !isAuthorized(req)) {
    return sendJson(req, res, 401, {
      error: 'Unauthorized: token API tidak valid atau belum diisi.',
    });
  }

  try {
    if (req.method === 'GET' && pathname === '/api/status') {
      return sendJson(req, res, 200, getBotStatus());
    }

    if (req.method === 'GET' && pathname === '/api/logs') {
      const source = parsedUrl.searchParams.get('source') || 'live';
      const limit = parseInt(parsedUrl.searchParams.get('limit') || '200', 10);
      const safeLimit = Math.min(Math.max(1, Number.isFinite(limit) ? limit : 200), 500);

      if (source === 'service-error') {
        const lines = readFileTail(path.resolve('./service-error.log'), safeLimit);
        return sendJson(req, res, 200, { source, lines });
      }
      if (source === 'service-output') {
        const lines = readFileTail(path.resolve('./service-output.log'), safeLimit);
        return sendJson(req, res, 200, { source, lines });
      }

      const level = parsedUrl.searchParams.get('level') || 'all';
      const sinceId = parseInt(parsedUrl.searchParams.get('sinceId') || '0', 10);
      const entries = getRecentLogs({
        limit: safeLimit,
        sinceId: Number.isFinite(sinceId) ? sinceId : 0,
        level,
      });
      return sendJson(req, res, 200, { source: 'live', entries });
    }

    if (req.method === 'GET' && pathname === '/api/history') {
      const limit = parseInt(parsedUrl.searchParams.get('limit') || '50', 10);
      const safeLimit = Math.min(Math.max(1, Number.isFinite(limit) ? limit : 50), 200);
      return sendJson(req, res, 200, {
        actions: getRecentActionLogs(safeLimit),
        repliedComments: getRecentRepliedComments(safeLimit),
        interactedPosts: getRecentInteractedPosts(safeLimit),
      });
    }

    if (req.method === 'GET' && pathname === '/api/screenshots') {
      return sendJson(req, res, 200, { items: listScreenshots() });
    }

    if (req.method === 'GET' && pathname.startsWith('/api/screenshots/')) {
      const rawName = decodeURIComponent(pathname.slice('/api/screenshots/'.length));
      const safeName = path.basename(rawName);
      if (!SCREENSHOT_NAME_REGEX.test(safeName)) {
        return sendJson(req, res, 400, { error: 'Nama file screenshot tidak valid.' });
      }
      const filePath = path.join(LOGS_DIR, safeName);
      if (!fs.existsSync(filePath)) {
        return sendJson(req, res, 404, { error: 'Screenshot tidak ditemukan.' });
      }
      const ext = path.extname(safeName).toLowerCase();
      res.statusCode = 200;
      res.setHeader('Content-Type', ext === '.png' ? 'image/png' : 'image/jpeg');
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/bot/start') {
      const body = await readJsonBody(req);
      const result = startScheduler();
      let immediate = null;
      if (body?.runImmediately === 'post') {
        immediate = triggerPostNow();
      } else if (body?.runImmediately === 'interact') {
        immediate = triggerInteractNow();
      }
      return sendJson(req, res, 200, {
        ok: true,
        ...result,
        immediate,
        status: getBotStatus(),
      });
    }

    if (req.method === 'POST' && pathname === '/api/bot/stop') {
      const result = stopScheduler();
      return sendJson(req, res, 200, {
        ok: true,
        ...result,
        status: getBotStatus(),
      });
    }

    if (req.method === 'POST' && pathname === '/api/bot/post') {
      const result = triggerPostNow();
      return sendJson(req, res, result.accepted ? 202 : 409, {
        ok: result.accepted,
        ...result,
        status: getBotStatus(),
      });
    }

    if (req.method === 'POST' && pathname === '/api/bot/interact') {
      const result = triggerInteractNow();
      return sendJson(req, res, result.accepted ? 202 : 409, {
        ok: result.accepted,
        ...result,
        status: getBotStatus(),
      });
    }

    return sendJson(req, res, 404, { error: 'Endpoint tidak ditemukan.' });
  } catch (err) {
    console.error('[ControlAPI] Error menangani request:', err.message);
    return sendJson(req, res, 500, { error: err.message });
  }
}

/**
 * Menyalakan server HTTP Control API
 * @returns {Promise<http.Server>}
 */
export function startControlServer() {
  installLogger();

  const server = http.createServer((req, res) => {
    void handleRequest(req, res);
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(SETTINGS.api.port, SETTINGS.api.host, () => {
      console.log(`[ControlAPI] Berjalan di http://${SETTINGS.api.host}:${SETTINGS.api.port}`);
      if (!SETTINGS.api.token) {
        console.log('[ControlAPI] Auth token tidak diset (mode lokal). Set WEB_API_TOKEN jika di-expose ke internet.');
      } else {
        console.log('[ControlAPI] Proteksi Bearer token aktif.');
      }
      resolve(server);
    });
  });
}

// Jika dijalankan langsung (`npm run server`), mulai dalam mode siaga (tunggu klik Start di web)
const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isDirectRun) {
  installLogger();
  startControlServer()
    .then(() => {
      console.log('[Server] Mode siaga aktif. Klik "Start Bot" di Web Dashboard untuk mengaktifkan jadwal otomatis.');
    })
    .catch((err) => {
      console.error('[Server] Gagal menyalakan Control API:', err.message);
      process.exit(1);
    });

  process.on('SIGINT', () => {
    console.log('\n[Process] Menangkap sinyal SIGINT. Menghentikan server dengan aman...');
    stopScheduler();
    process.exit(0);
  });

  process.on('SIGTERM', () => {
    console.log('\n[Process] Menangkap sinyal SIGTERM. Menghentikan server dengan aman...');
    stopScheduler();
    process.exit(0);
  });

  process.on('unhandledRejection', (reason, promise) => {
    console.error('[Process] Unhandled Rejection pada:', promise, 'alasan:', reason);
  });
}
