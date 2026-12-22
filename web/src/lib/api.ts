import type {
  BotStatus,
  ConnectionConfig,
  HistoryResponse,
  LiveLogEntry,
  ScreenshotItem,
} from './types';

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export function normalizeBaseUrl(rawUrl: string): string {
  return rawUrl.trim().replace(/\/+$/, '');
}

async function requestJson<T>(
  config: ConnectionConfig,
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const baseUrl = normalizeBaseUrl(config.baseUrl);
  if (!baseUrl) {
    throw new ApiError('URL backend API belum diisi.', 0);
  }

  const headers: Record<string, string> = {
    ...(init.headers as Record<string, string> | undefined),
  };

  if (init.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (config.token.trim()) {
    headers.Authorization = `Bearer ${config.token.trim()}`;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  try {
    const response = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers,
      signal: controller.signal,
    });

    const text = await response.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }

    if (!response.ok) {
      const message =
        typeof data === 'object' && data && 'error' in data && typeof data.error === 'string'
          ? data.error
          : typeof data === 'object' && data && 'reason' in data && typeof data.reason === 'string'
            ? data.reason
            : `Request gagal (${response.status})`;
      throw new ApiError(message, response.status);
    }

    return data as T;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err instanceof Error && err.name === 'AbortError') {
      throw new ApiError('Koneksi ke backend API timeout.', 0);
    }
    throw new ApiError(
      'Tidak dapat terhubung ke backend Node.js. Pastikan server aktif dan CORS_ORIGINS sudah mengizinkan origin ini.',
      0
    );
  } finally {
    clearTimeout(timeout);
  }
}

export function fetchStatus(config: ConnectionConfig): Promise<BotStatus> {
  return requestJson<BotStatus>(config, '/api/status');
}

export function fetchLiveLogs(
  config: ConnectionConfig,
  level: 'all' | 'info' | 'warn' | 'error' = 'all',
  limit = 200
): Promise<{ source: 'live'; entries: LiveLogEntry[] }> {
  return requestJson(config, `/api/logs?source=live&level=${level}&limit=${limit}`);
}

export function fetchServiceLogs(
  config: ConnectionConfig,
  source: 'service-error' | 'service-output',
  limit = 120
): Promise<{ source: string; lines: string[] }> {
  return requestJson(config, `/api/logs?source=${source}&limit=${limit}`);
}

export function fetchHistory(config: ConnectionConfig, limit = 50): Promise<HistoryResponse> {
  return requestJson<HistoryResponse>(config, `/api/history?limit=${limit}`);
}

export function fetchScreenshots(
  config: ConnectionConfig
): Promise<{ items: ScreenshotItem[] }> {
  return requestJson<{ items: ScreenshotItem[] }>(config, '/api/screenshots');
}

export async function fetchScreenshotBlobUrl(
  config: ConnectionConfig,
  filename: string
): Promise<string> {
  const baseUrl = normalizeBaseUrl(config.baseUrl);
  const headers: Record<string, string> = {};
  if (config.token.trim()) {
    headers.Authorization = `Bearer ${config.token.trim()}`;
  }
  const response = await fetch(
    `${baseUrl}/api/screenshots/${encodeURIComponent(filename)}`,
    { headers }
  );
  if (!response.ok) {
    throw new ApiError(`Gagal memuat screenshot (${response.status})`, response.status);
  }
  const blob = await response.blob();
  return URL.createObjectURL(blob);
}

export function startBot(
  config: ConnectionConfig,
  runImmediately?: 'post' | 'interact'
): Promise<{ ok: boolean; status: BotStatus }> {
  return requestJson(config, '/api/bot/start', {
    method: 'POST',
    body: JSON.stringify(runImmediately ? { runImmediately } : {}),
  });
}

export function stopBot(config: ConnectionConfig): Promise<{ ok: boolean; status: BotStatus }> {
  return requestJson(config, '/api/bot/stop', { method: 'POST' });
}

export function triggerPost(config: ConnectionConfig): Promise<{ ok: boolean; status: BotStatus }> {
  return requestJson(config, '/api/bot/post', { method: 'POST' });
}

export function triggerInteract(
  config: ConnectionConfig
): Promise<{ ok: boolean; status: BotStatus }> {
  return requestJson(config, '/api/bot/interact', { method: 'POST' });
}
