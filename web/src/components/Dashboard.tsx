'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Camera,
  CheckCircle2,
  Clock,
  ExternalLink,
  Heart,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  MessageCircle,
  Play,
  RefreshCw,
  Settings2,
  Square,
  Terminal,
  WifiOff,
  X,
} from 'lucide-react';
import {
  ApiError,
  fetchHistory,
  fetchLiveLogs,
  fetchScreenshotBlobUrl,
  fetchScreenshots,
  fetchServiceLogs,
  fetchStatus,
  normalizeBaseUrl,
  startBot,
  stopBot,
  triggerInteract,
  triggerPost,
} from '@/lib/api';
import type {
  BotStatus,
  ConnectionConfig,
  HistoryResponse,
  LiveLogEntry,
  ScreenshotItem,
} from '@/lib/types';

const STORAGE_URL_KEY = 'niogram_api_url';
const STORAGE_TOKEN_KEY = 'niogram_api_token';
const DEFAULT_API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://127.0.0.1:3001';
const DEFAULT_IG_USERNAME = 'nio.elav';
const DEFAULT_IG_PROFILE_URL = `https://www.instagram.com/${DEFAULT_IG_USERNAME}/`;

function getSafeExternalUrl(rawUrl: string | undefined, fallback: string): string {
  const candidate = rawUrl?.trim() || fallback;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // Fallback ke URL default jika tidak valid
  }
  return fallback;
}

type TabKey = 'logs' | 'history' | 'screenshots';
type LogSource = 'live' | 'service-error' | 'service-output';
type LogLevel = 'all' | 'info' | 'warn' | 'error';

function formatUptime(seconds: number): string {
  if (!seconds || seconds < 0) return '0d 0j 0m';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}h ${hours}j ${mins}m`;
  if (hours > 0) return `${hours}j ${mins}m`;
  return `${mins}m ${seconds % 60}d`;
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '-';
  // SQLite CURRENT_TIMESTAMP berformat "YYYY-MM-DD HH:MM:SS" (UTC)
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(iso)
    ? `${iso.replace(' ', 'T')}Z`
    : iso;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('id-ID', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Jakarta',
  }).format(date);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function Dashboard() {
  const [config, setConfig] = useState<ConnectionConfig>({
    baseUrl: DEFAULT_API_URL,
    token: '',
  });
  const [configLoaded, setConfigLoaded] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [draftUrl, setDraftUrl] = useState(DEFAULT_API_URL);
  const [draftToken, setDraftToken] = useState('');

  const [status, setStatus] = useState<BotStatus | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [isAuthError, setIsAuthError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  const [activeTab, setActiveTab] = useState<TabKey>('logs');
  const [logSource, setLogSource] = useState<LogSource>('live');
  const [logLevel, setLogLevel] = useState<LogLevel>('all');
  const [liveLogs, setLiveLogs] = useState<LiveLogEntry[]>([]);
  const [serviceLines, setServiceLines] = useState<string[]>([]);
  const [history, setHistory] = useState<HistoryResponse | null>(null);
  const [screenshots, setScreenshots] = useState<ScreenshotItem[]>([]);
  const [screenshotUrls, setScreenshotUrls] = useState<Record<string, string>>({});
  const [previewName, setPreviewName] = useState<string | null>(null);

  const logEndRef = useRef<HTMLDivElement | null>(null);
  const createdBlobUrls = useRef<string[]>([]);

  // Muat konfigurasi backend dari localStorage (tidak pernah menyimpan rahasia di GitHub Pages)
  useEffect(() => {
    try {
      const savedUrl = localStorage.getItem(STORAGE_URL_KEY) || DEFAULT_API_URL;
      const savedToken = localStorage.getItem(STORAGE_TOKEN_KEY) || '';
      setConfig({ baseUrl: savedUrl, token: savedToken });
      setDraftUrl(savedUrl);
      setDraftToken(savedToken);
    } catch {
      // Abaikan jika storage tidak tersedia
    } finally {
      setConfigLoaded(true);
    }
  }, []);

  // Bersihkan blob URL saat unmount
  useEffect(() => {
    return () => {
      for (const url of createdBlobUrls.current) {
        URL.revokeObjectURL(url);
      }
      createdBlobUrls.current = [];
    };
  }, []);

  const showToast = useCallback((type: 'ok' | 'error', text: string) => {
    setFeedback({ type, text });
    window.setTimeout(() => {
      setFeedback((curr) => (curr?.text === text ? null : curr));
    }, 4500);
  }, []);

  const loadData = useCallback(
    async (silent = false) => {
      if (!configLoaded) return;
      if (!silent) setRefreshing(true);

      try {
        const nextStatus = await fetchStatus(config);
        setStatus(nextStatus);
        setConnectionError(null);
        setIsAuthError(false);

        if (activeTab === 'logs') {
          if (logSource === 'live') {
            const res = await fetchLiveLogs(config, logLevel, 250);
            setLiveLogs(res.entries);
          } else {
            const res = await fetchServiceLogs(config, logSource, 150);
            setServiceLines(res.lines);
          }
        } else if (activeTab === 'history') {
          const res = await fetchHistory(config, 50);
          setHistory(res);
        } else if (activeTab === 'screenshots') {
          const res = await fetchScreenshots(config);
          setScreenshots(res.items);
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          setIsAuthError(true);
          setConnectionError('Token API salah atau belum diisi. Buka Pengaturan untuk memasukkan WEB_API_TOKEN.');
        } else {
          setIsAuthError(false);
          setConnectionError(err instanceof Error ? err.message : 'Gagal terhubung ke backend API.');
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [activeTab, config, configLoaded, logLevel, logSource]
  );

  // Fetch awal + polling otomatis setiap 5 detik
  useEffect(() => {
    if (!configLoaded) return;
    void loadData(false);

    if (!autoRefresh) return;
    const timer = window.setInterval(() => {
      void loadData(true);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, configLoaded, loadData]);

  // Ambil blob screenshot secara aman dengan Bearer header
  useEffect(() => {
    if (activeTab !== 'screenshots' || screenshots.length === 0 || connectionError) return;

    let cancelled = false;
    const loadMissing = async () => {
      const missing = screenshots.filter((item) => !screenshotUrls[item.name]);
      if (missing.length === 0) return;

      const additions: Record<string, string> = {};
      for (const item of missing.slice(0, 12)) {
        try {
          const blobUrl = await fetchScreenshotBlobUrl(config, item.name);
          if (cancelled) {
            URL.revokeObjectURL(blobUrl);
            return;
          }
          createdBlobUrls.current.push(blobUrl);
          additions[item.name] = blobUrl;
        } catch {
          // Lewati file yang gagal dimuat
        }
      }
      if (!cancelled && Object.keys(additions).length > 0) {
        setScreenshotUrls((prev) => ({ ...prev, ...additions }));
      }
    };

    void loadMissing();
    return () => {
      cancelled = true;
    };
  }, [activeTab, config, connectionError, screenshotUrls, screenshots]);

  // Auto-scroll log ke baris terbaru
  useEffect(() => {
    if (activeTab === 'logs') {
      logEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [activeTab, liveLogs.length, serviceLines.length]);

  const handleSaveSettings = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned: ConnectionConfig = {
      baseUrl: normalizeBaseUrl(draftUrl),
      token: draftToken.trim(),
    };
    setConfig(cleaned);
    setScreenshotUrls({});
    try {
      localStorage.setItem(STORAGE_URL_KEY, cleaned.baseUrl);
      localStorage.setItem(STORAGE_TOKEN_KEY, cleaned.token);
    } catch {
      // Abaikan
    }
    setShowSettings(false);
    showToast('ok', 'Pengaturan koneksi backend disimpan.');
  };

  const runAction = async (
    key: string,
    fn: () => Promise<{ ok: boolean; status: BotStatus }>,
    successMsg: string
  ) => {
    setActionBusy(key);
    try {
      const res = await fn();
      setStatus(res.status);
      showToast('ok', successMsg);
      void loadData(true);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Gagal menjalankan aksi.');
    } finally {
      setActionBusy(null);
    }
  };

  const statusMeta = useMemo(() => {
    if (connectionError || !status) {
      return {
        label: 'Offline',
        dotClass: 'bg-zinc-500',
        badgeClass: 'border-zinc-700 bg-zinc-800/80 text-zinc-300',
      };
    }
    if (status.state === 'running') {
      return {
        label: status.activeTask === 'post' ? 'Berjalan: Auto Post' : 'Berjalan: Like & Komen',
        dotClass: 'bg-amber-400 animate-pulse',
        badgeClass: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
      };
    }
    if (status.state === 'scheduled') {
      return {
        label: 'Aktif (Terjadwal)',
        dotClass: 'bg-emerald-400',
        badgeClass: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
      };
    }
    return {
      label: 'Siaga (Berhenti)',
      dotClass: 'bg-sky-400',
      badgeClass: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
    };
  }, [connectionError, status]);

  const progressPct = (used: number, max: number) => {
    if (!max || max <= 0) return 0;
    return Math.min(100, Math.round((used / max) * 100));
  };

  const igUsername = status?.profile?.username || DEFAULT_IG_USERNAME;
  const igProfileUrl = getSafeExternalUrl(status?.profile?.url, DEFAULT_IG_PROFILE_URL);

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
        {/* Header */}
        <header className="flex flex-col gap-4 border-b border-zinc-800/90 pb-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-fuchsia-600 shadow-lg shadow-indigo-500/20">
                <Activity className="h-5 w-5 text-white" />
              </div>
              <div>
                <h1 className="text-xl font-semibold tracking-tight text-white">
                  Niogram Control Center
                </h1>
                <p className="text-xs text-zinc-400">
                  Monitoring & kontrol worker otomasi Instagram lokal / VPS
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium ${statusMeta.badgeClass}`}
            >
              <span className={`h-2 w-2 rounded-full ${statusMeta.dotClass}`} />
              {statusMeta.label}
            </span>

            <button
              type="button"
              onClick={() => setAutoRefresh((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                autoRefresh
                  ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-300'
                  : 'border-zinc-700 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
              }`}
              title="Toggle auto-refresh setiap 5 detik"
            >
              <Clock className="h-3.5 w-3.5" />
              {autoRefresh ? 'Live 5s' : 'Paused'}
            </button>

            <button
              type="button"
              onClick={() => void loadData(false)}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-zinc-800 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>

            <a
              href={igProfileUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-fuchsia-500/40 bg-fuchsia-500/15 px-3 py-1.5 text-xs font-medium text-fuchsia-200 transition hover:bg-fuchsia-500/25"
              title={`Buka profil Instagram @${igUsername}`}
            >
              <ExternalLink className="h-3.5 w-3.5" />
              @{igUsername}
            </a>

            <button
              type="button"
              onClick={() => {
                setDraftUrl(config.baseUrl);
                setDraftToken(config.token);
                setShowSettings(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-zinc-800"
            >
              <Settings2 className="h-3.5 w-3.5" />
              Koneksi
            </button>
          </div>
        </header>

        {/* Toast Feedback */}
        {feedback && (
          <div
            className={`mt-4 flex items-center justify-between rounded-xl border px-4 py-2.5 text-sm ${
              feedback.type === 'ok'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
            }`}
          >
            <span className="flex items-center gap-2">
              {feedback.type === 'ok' ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <AlertTriangle className="h-4 w-4 shrink-0" />
              )}
              {feedback.text}
            </span>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="rounded p-1 opacity-70 hover:opacity-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Offline / Auth Banner */}
        {connectionError && (
          <div className="mt-4 rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-200">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex items-start gap-3">
                {isAuthError ? (
                  <KeyRound className="mt-0.5 h-5 w-5 shrink-0 text-rose-300" />
                ) : (
                  <WifiOff className="mt-0.5 h-5 w-5 shrink-0 text-rose-300" />
                )}
                <div>
                  <p className="font-medium text-rose-100">
                    {isAuthError ? 'Autentikasi Diperlukan' : 'Backend Worker Tidak Terjangkau'}
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-rose-200/90">{connectionError}</p>
                  <p className="mt-2 font-mono text-[11px] text-rose-300/90">
                    Target API: {config.baseUrl || '(belum diisi)'} — jalankan{' '}
                    <span className="rounded bg-black/30 px-1.5 py-0.5">npm run server</span> (mode
                    siaga) atau{' '}
                    <span className="rounded bg-black/30 px-1.5 py-0.5">npm start</span> (auto
                    jadwal).
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowSettings(true)}
                className="shrink-0 rounded-lg border border-rose-400/40 bg-rose-500/20 px-3 py-1.5 text-xs font-medium text-rose-100 hover:bg-rose-500/30"
              >
                Atur Koneksi
              </button>
            </div>
          </div>
        )}

        {/* Browser / Session Warning Banner */}
        {status && (!status.browser.exists || !status.session.exists) && (
          <div className="mt-4 space-y-2">
            {!status.browser.exists && (
              <div className="flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                <div>
                  <p className="font-semibold text-amber-100">
                    Chromium Playwright tidak ditemukan
                  </p>
                  <p className="mt-1">{status.browser.hint}</p>
                  {status.browser.executablePath && (
                    <p className="mt-1 break-all font-mono text-[11px] text-amber-300/90">
                      Path dicari: {status.browser.executablePath}
                    </p>
                  )}
                </div>
              </div>
            )}
            {!status.session.exists && (
              <div className="flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                <div>
                  <p className="font-semibold text-amber-100">File session.json belum ada</p>
                  <p className="mt-1">
                    Jalankan <code className="rounded bg-black/30 px-1.5 py-0.5">npm run login</code>{' '}
                    di terminal untuk login Instagram secara manual dan menyimpan sesi terlebih
                    dahulu.
                  </p>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Control Bar */}
        <section className="mt-5 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-sm font-semibold text-white">Kontrol Otomasi</h2>
              <p className="text-xs text-zinc-400">
                {status
                  ? `Jadwal post: ${status.schedule.postLabel} · Interaksi: ${status.schedule.interactLabel}`
                  : 'Menunggu koneksi ke backend Node.js...'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {status?.schedulerRunning ? (
                <button
                  type="button"
                  disabled={!status || Boolean(actionBusy)}
                  onClick={() =>
                    void runAction('stop', () => stopBot(config), 'Scheduler bot dihentikan.')
                  }
                  className="inline-flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-500/15 px-4 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {actionBusy === 'stop' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Square className="h-3.5 w-3.5" />
                  )}
                  Stop Jadwal
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!status || Boolean(actionBusy)}
                  onClick={() =>
                    void runAction(
                      'start',
                      () => startBot(config),
                      'Scheduler bot diaktifkan! Menunggu jadwal berikutnya.'
                    )
                  }
                  className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-emerald-600/20 transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {actionBusy === 'start' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                  Start Bot
                </button>
              )}

              <button
                type="button"
                disabled={!status || status.isTaskRunning || Boolean(actionBusy)}
                onClick={() =>
                  void runAction(
                    'post',
                    () => triggerPost(config),
                    'Siklus Auto Post dimulai di background!'
                  )
                }
                className="inline-flex items-center gap-2 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-3.5 py-2 text-xs font-semibold text-indigo-200 transition hover:bg-indigo-500/25 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {actionBusy === 'post' || status?.activeTask === 'post' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ImageIcon className="h-3.5 w-3.5" />
                )}
                Post Sekarang
              </button>

              <button
                type="button"
                disabled={!status || status.isTaskRunning || Boolean(actionBusy)}
                onClick={() =>
                  void runAction(
                    'interact',
                    () => triggerInteract(config),
                    'Siklus Like & Komen dimulai di background!'
                  )
                }
                className="inline-flex items-center gap-2 rounded-lg border border-fuchsia-500/40 bg-fuchsia-500/15 px-3.5 py-2 text-xs font-semibold text-fuchsia-200 transition hover:bg-fuchsia-500/25 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {actionBusy === 'interact' || status?.activeTask === 'interact' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Heart className="h-3.5 w-3.5" />
                )}
                Like & Komen Sekarang
              </button>
            </div>
          </div>

          {status?.lastError && (
            <div className="mt-3 rounded-lg border border-rose-500/25 bg-rose-950/30 px-3 py-2 text-xs text-rose-200">
              <span className="font-semibold">Error terakhir ({status.lastError.task}):</span>{' '}
              {status.lastError.message}{' '}
              <span className="text-rose-300/70">
                ({formatDateTime(status.lastError.occurredAt)})
              </span>
            </div>
          )}
        </section>

        {/* Quota & Status Cards */}
        <section className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>Postingan Hari Ini</span>
              <ImageIcon className="h-4 w-4 text-indigo-400" />
            </div>
            <div className="mt-2 flex items-baseline gap-1.5">
              <span className="text-2xl font-bold text-white">
                {status ? status.stats.today.posts : '-'}
              </span>
              <span className="text-sm text-zinc-500">
                / {status ? status.limits.maxPostsPerDay : '-'}
              </span>
            </div>
            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
              <div
                className="h-full rounded-full bg-indigo-500 transition-all"
                style={{
                  width: `${
                    status
                      ? progressPct(status.stats.today.posts, status.limits.maxPostsPerDay)
                      : 0
                  }%`,
                }}
              />
            </div>
            <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-zinc-500">
              <span className="truncate">
                Total: {status?.stats.totals.post.count ?? '-'} · Terakhir:{' '}
                {formatDateTime(status?.stats.totals.post.lastAt)}
              </span>
              <a
                href={igProfileUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex shrink-0 items-center gap-1 text-indigo-400 hover:text-indigo-300"
              >
                Lihat
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>Like Hari Ini</span>
              <Heart className="h-4 w-4 text-rose-400" />
            </div>
            <div className="mt-2 flex items-baseline gap-1.5">
              <span className="text-2xl font-bold text-white">
                {status ? status.stats.today.likes : '-'}
              </span>
              <span className="text-sm text-zinc-500">
                / {status ? status.limits.maxLikesPerDay : '-'}
              </span>
            </div>
            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
              <div
                className="h-full rounded-full bg-rose-500 transition-all"
                style={{
                  width: `${
                    status
                      ? progressPct(status.stats.today.likes, status.limits.maxLikesPerDay)
                      : 0
                  }%`,
                }}
              />
            </div>
            <p className="mt-2 text-[11px] text-zinc-500">
              Total: {status?.stats.totals.like.count ?? '-'} · Terakhir:{' '}
              {formatDateTime(status?.stats.totals.like.lastAt)}
            </p>
          </div>

          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>Komentar Hari Ini</span>
              <MessageCircle className="h-4 w-4 text-emerald-400" />
            </div>
            <div className="mt-2 flex items-baseline gap-1.5">
              <span className="text-2xl font-bold text-white">
                {status ? status.stats.today.comments : '-'}
              </span>
              <span className="text-sm text-zinc-500">
                / {status ? status.limits.maxCommentsPerDay : '-'}
              </span>
            </div>
            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
              <div
                className="h-full rounded-full bg-emerald-500 transition-all"
                style={{
                  width: `${
                    status
                      ? progressPct(status.stats.today.comments, status.limits.maxCommentsPerDay)
                      : 0
                  }%`,
                }}
              />
            </div>
            <p className="mt-2 text-[11px] text-zinc-500">
              Reply: {status?.stats.today.commentReplies ?? '-'} · Outbound:{' '}
              {status?.stats.today.commentOutbound ?? '-'}
            </p>
          </div>

          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>Sesi & Sistem</span>
              <CheckCircle2
                className={`h-4 w-4 ${
                  status?.browser.exists && status?.session.exists
                    ? 'text-emerald-400'
                    : 'text-amber-400'
                }`}
              />
            </div>
            <div className="mt-2 space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-zinc-400">session.json</span>
                <span
                  className={
                    status?.session.exists ? 'font-medium text-emerald-300' : 'text-rose-300'
                  }
                >
                  {status ? (status.session.exists ? 'Tersedia' : 'Hilang') : '-'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-zinc-400">Chromium</span>
                <span
                  className={
                    status?.browser.exists ? 'font-medium text-emerald-300' : 'text-amber-300'
                  }
                >
                  {status ? (status.browser.exists ? 'Siap' : 'Tidak Ada') : '-'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-zinc-400">Jam Aktif</span>
                <span className="text-zinc-200">
                  {status
                    ? `${status.schedule.startHour}:00–${status.schedule.endHour}:00 WIB`
                    : '-'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-zinc-400">Uptime</span>
                <span className="text-zinc-200">
                  {status ? formatUptime(status.uptimeSeconds) : '-'}
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* Main Tabbed Panel */}
        <section className="mt-5 rounded-2xl border border-zinc-800 bg-zinc-900/60">
          <div className="flex flex-col gap-3 border-b border-zinc-800 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setActiveTab('logs')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  activeTab === 'logs'
                    ? 'bg-zinc-800 text-white'
                    : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200'
                }`}
              >
                <Terminal className="h-3.5 w-3.5" />
                Log Aktivitas
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('history')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  activeTab === 'history'
                    ? 'bg-zinc-800 text-white'
                    : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200'
                }`}
              >
                <Activity className="h-3.5 w-3.5" />
                Riwayat SQLite
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('screenshots')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  activeTab === 'screenshots'
                    ? 'bg-zinc-800 text-white'
                    : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200'
                }`}
              >
                <Camera className="h-3.5 w-3.5" />
                Screenshot Error
              </button>
            </div>

            {activeTab === 'logs' && (
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={logSource}
                  onChange={(e) => setLogSource(e.target.value as LogSource)}
                  className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs text-zinc-200 focus:border-indigo-500 focus:outline-none"
                >
                  <option value="live">Live Memory Log</option>
                  <option value="service-output">service-output.log</option>
                  <option value="service-error">service-error.log</option>
                </select>
                {logSource === 'live' && (
                  <select
                    value={logLevel}
                    onChange={(e) => setLogLevel(e.target.value as LogLevel)}
                    className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs text-zinc-200 focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="all">Semua level</option>
                    <option value="info">Info</option>
                    <option value="warn">Warning</option>
                    <option value="error">Error</option>
                  </select>
                )}
              </div>
            )}
          </div>

          <div className="p-4">
            {loading && !status && !connectionError ? (
              <div className="flex h-64 items-center justify-center gap-2 text-sm text-zinc-400">
                <Loader2 className="h-4 w-4 animate-spin" />
                Menghubungkan ke Niogram backend...
              </div>
            ) : activeTab === 'logs' ? (
              <div className="log-scroll h-96 overflow-y-auto rounded-xl border border-zinc-800 bg-zinc-950 p-3 font-mono text-xs leading-relaxed">
                {logSource === 'live' ? (
                  liveLogs.length === 0 ? (
                    <p className="py-12 text-center text-zinc-500">
                      Belum ada log live pada sesi ini. Klik <strong>Start Bot</strong>,{' '}
                      <strong>Post Sekarang</strong>, atau cek{' '}
                      <strong>service-output.log</strong>.
                    </p>
                  ) : (
                    liveLogs.map((entry) => (
                      <div key={entry.id} className="whitespace-pre-wrap break-words py-0.5">
                        <span className="text-zinc-500">[{entry.timestamp}]</span>{' '}
                        <span
                          className={
                            entry.level === 'error'
                              ? 'text-rose-400'
                              : entry.level === 'warn'
                                ? 'text-amber-300'
                                : 'text-zinc-200'
                          }
                        >
                          {entry.message}
                        </span>
                      </div>
                    ))
                  )
                ) : serviceLines.length === 0 ? (
                  <p className="py-12 text-center text-zinc-500">
                    File {logSource}.log kosong atau belum dibuat.
                  </p>
                ) : (
                  serviceLines.map((line, index) => (
                    <div
                      key={`${logSource}-${index}`}
                      className={`whitespace-pre-wrap break-words py-0.5 ${
                        logSource === 'service-error' ? 'text-rose-300/90' : 'text-zinc-300'
                      }`}
                    >
                      {line}
                    </div>
                  ))
                )}
                <div ref={logEndRef} />
              </div>
            ) : activeTab === 'history' ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-zinc-800 text-zinc-400">
                    <tr>
                      <th className="px-3 py-2.5 font-medium">Waktu (WIB)</th>
                      <th className="px-3 py-2.5 font-medium">Aksi</th>
                      <th className="px-3 py-2.5 font-medium">Target</th>
                      <th className="px-3 py-2.5 font-medium">Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/70">
                    {!history || history.actions.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-3 py-10 text-center text-zinc-500">
                          Belum ada riwayat aksi tersimpan di SQLite.
                        </td>
                      </tr>
                    ) : (
                      history.actions.map((item) => (
                        <tr key={item.id} className="hover:bg-zinc-800/40">
                          <td className="whitespace-nowrap px-3 py-2.5 text-zinc-400">
                            {formatDateTime(item.created_at)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5">
                            <span
                              className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${
                                item.action_type === 'post'
                                  ? 'bg-indigo-500/15 text-indigo-300'
                                  : item.action_type === 'like'
                                    ? 'bg-rose-500/15 text-rose-300'
                                    : 'bg-emerald-500/15 text-emerald-300'
                              }`}
                            >
                              {item.action_type}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 font-mono text-zinc-300">
                            {item.target_id || '-'}
                          </td>
                          <td className="max-w-md truncate px-3 py-2.5 text-zinc-400">
                            {item.details || '-'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            ) : screenshots.length === 0 ? (
              <div className="flex h-56 flex-col items-center justify-center gap-2 text-center text-xs text-zinc-500">
                <Camera className="h-8 w-8 text-zinc-700" />
                <p>Belum ada screenshot error di folder ./logs/.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {screenshots.map((item) => {
                  const imgUrl = screenshotUrls[item.name];
                  return (
                    <button
                      key={item.name}
                      type="button"
                      onClick={() => imgUrl && setPreviewName(item.name)}
                      className="group overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950 text-left transition hover:border-indigo-500/50"
                    >
                      <div className="flex h-40 items-center justify-center bg-zinc-900">
                        {imgUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={imgUrl}
                            alt={item.name}
                            className="h-full w-full object-cover transition group-hover:scale-[1.02]"
                          />
                        ) : (
                          <Loader2 className="h-5 w-5 animate-spin text-zinc-600" />
                        )}
                      </div>
                      <div className="p-2.5">
                        <p className="truncate font-mono text-[11px] text-zinc-200">{item.name}</p>
                        <p className="mt-0.5 text-[11px] text-zinc-500">
                          {formatDateTime(item.updatedAt)} · {formatBytes(item.sizeBytes)}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        <footer className="mt-6 flex flex-col items-center justify-between gap-2 text-[11px] text-zinc-500 sm:flex-row">
          <span>Niogram Web Client · Static Export (kompatibel GitHub Pages)</span>
          <span>
            API terhubung ke: <code className="text-zinc-400">{config.baseUrl}</code>
          </span>
        </footer>
      </div>

      {/* Modal Pengaturan Koneksi */}
      {showSettings && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleSaveSettings}
            className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-5 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-white">Pengaturan Koneksi Backend</h3>
              <button
                type="button"
                onClick={() => setShowSettings(false)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-zinc-400">
              Nilai ini hanya disimpan di browser (<code className="text-zinc-300">localStorage</code>
              ) sehingga aman saat frontend di-host di GitHub Pages.
            </p>

            <div className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">
                  URL Backend Control API
                </label>
                <input
                  type="url"
                  required
                  value={draftUrl}
                  onChange={(e) => setDraftUrl(e.target.value)}
                  placeholder="http://127.0.0.1:3001 atau https://tunnel-kamu.trycloudflare.com"
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">
                  API Token (<code className="text-zinc-400">WEB_API_TOKEN</code>, opsional)
                </label>
                <input
                  type="password"
                  value={draftToken}
                  onChange={(e) => setDraftToken(e.target.value)}
                  placeholder="Kosongkan jika akses lokal tanpa token"
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowSettings(false)}
                className="rounded-lg border border-zinc-700 px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-800"
              >
                Batal
              </button>
              <button
                type="submit"
                className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
              >
                Simpan & Hubungkan
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Lightbox Screenshot */}
      {previewName && screenshotUrls[previewName] && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
          onClick={() => setPreviewName(null)}
        >
          <div className="relative max-h-[90vh] max-w-5xl" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setPreviewName(null)}
              className="absolute -top-10 right-0 rounded-lg bg-zinc-800 px-3 py-1 text-xs text-white hover:bg-zinc-700"
            >
              Tutup
            </button>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={screenshotUrls[previewName]}
              alt={previewName}
              className="max-h-[85vh] rounded-xl border border-zinc-700 object-contain"
            />
          </div>
        </div>
      )}
    </div>
  );
}
