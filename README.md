# Niogram — Otomasi Instagram + Web Control Center

Aplikasi otomasi Instagram berbasis **Node.js (ES Modules)** menggunakan **Playwright Extra + Stealth Plugin**, SQLite (`node:sqlite`), LLM untuk balasan komentar, dan **Next.js Control Center** (static export, kompatibel GitHub Pages) untuk memantau dan mengontrol worker dari browser.

> **Catatan Arsitektur (Opsi A):** GitHub Pages hanya menghosting **UI dashboard Next.js statis**. Mesin otomasi (Playwright, Chromium, SQLite, `session.json`, dan jadwal cron) tetap berjalan di **backend Node.js** pada PC lokal atau VPS Anda agar aman, persisten, dan menggunakan IP yang stabil.

---

## 🖥️ Demo & Live Preview

- **Web Client (GitHub Pages):** https://rashfox.github.io/botgram/
- **Profil Instagram Bot:** [@nio.elav](https://www.instagram.com/nio.elav/)

![Niogram Control Center Dashboard](docs/demo-dashboard.png)

> *Catatan:* Versi live di GitHub Pages menampilkan antarmuka web statis. Untuk mengontrol bot dan melihat log/kuota secara real-time, klik tombol **Koneksi** di dashboard lalu masukkan URL backend lokal/tunnel HTTPS dan `WEB_API_TOKEN` Anda.

---

## 📁 Struktur Direktori

```text
Niogram/
├── .env.example
├── .gitignore
├── package.json
├── niogram.db                  # Database SQLite (node:sqlite bawaan Node.js)
├── session.json                # Disimpan setelah login manual
├── logs/                       # Screenshot otomatis saat selector error
├── temp/                       # File unduhan gambar sementara sebelum di-upload
├── .github/workflows/
│   └── deploy-pages.yml        # Deploy otomatis web/out ke GitHub Pages
├── src/
│   ├── config/
│   │   ├── settings.js         # Konfigurasi limit, jam aktif, API server
│   │   └── persona.js          # Prompt karakter AI Penjaga Arsip Eldoria
│   ├── database/
│   │   └── db.js               # Database SQLite + query monitoring dashboard
│   ├── services/
│   │   ├── browserService.js   # Playwright + Stealth + diagnostik Chromium
│   │   ├── aiService.js        # Integrasi LLM & Waifu.best
│   │   └── logger.js           # Prefix WIB + ring buffer log untuk Web UI
│   ├── modules/
│   │   ├── autoPost.js         # Modul otomatisasi upload & posting
│   │   └── autoInteract.js     # Reply komentar & like postingan
│   ├── botController.js        # Orchestrator Start/Stop/Run Now + mutex
│   ├── server.js               # HTTP Control API (node:http + CORS + Bearer auth)
│   ├── loginHelper.js          # Tool login manual pertama kali (2FA/Captcha)
│   └── index.js                # Entrypoint auto-start scheduler + Control API
└── web/                        # Next.js 15 Dashboard (output: 'export')
    └── src/
        ├── app/
        ├── components/Dashboard.tsx
        └── lib/
```

---

## 🚀 Panduan Penggunaan

### 1. Instalasi Dependensi Backend
```bash
npm install
npx playwright install chromium
```

Salin `.env.example` menjadi `.env`, lalu sesuaikan:
- `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`
- `PLAYWRIGHT_BROWSERS_PATH` — **wajib diisi** jika bot dijalankan sebagai Windows Service (akun `SYSTEM`), contoh:
  ```env
  PLAYWRIGHT_BROWSERS_PATH=C:\Users\NAMA_USER\AppData\Local\ms-playwright
  ```
- Pengaturan Control API:
  ```env
  ENABLE_WEB_API=true
  API_HOST=127.0.0.1
  API_PORT=3001
  WEB_API_TOKEN=
  CORS_ORIGINS=http://localhost:3000,http://127.0.0.1:3000
  ```

### 2. Login Pertama Kali (Menyimpan `session.json`)
```bash
npm run login
```
Login Instagram di browser yang terbuka, selesaikan 2FA/Captcha jika ada, lalu tekan **ENTER** di terminal.

### 3. Menjalankan Backend Worker
Pilih salah satu mode:
- **Mode Siaga (direkomendasikan saat pakai Web Client):**
  ```bash
  npm run server
  ```
  Control API aktif di `http://127.0.0.1:3001`, tetapi jadwal cron belum berjalan sampai Anda klik **Start Bot** di web.
- **Mode Auto-Start (seperti sebelumnya + Control API):**
  ```bash
  npm start
  ```
  Scheduler langsung aktif sekaligus membuka Control API untuk monitoring.

### 4. Menjalankan Web Client (Next.js)
```bash
cd web
npm install
npm run dev
```
Buka `http://localhost:3000`. Dari dashboard Anda bisa:
- Memantau status bot, kuota harian (post/like/komentar), ketersediaan `session.json` & Chromium
- Klik **Start Bot / Stop Jadwal**
- Klik **Post Sekarang** atau **Like & Komen Sekarang** untuk trigger manual
- Melihat **Live Memory Log**, `service-output.log`, `service-error.log`
- Melihat **Riwayat SQLite** dan **Screenshot Error** di `./logs/`

---

## 🌐 Deploy Web Client ke GitHub Pages

Workflow `.github/workflows/deploy-pages.yml` otomatis membuild `web/out` saat push ke branch `web-apps`.

1. Di GitHub repository → **Settings → Pages → Source**, pilih **GitHub Actions**.
2. Karena frontend di GitHub Pages berjalan via **HTTPS** di domain publik (`https://<username>.github.io`):
   - Isi `WEB_API_TOKEN` yang kuat di file `.env` backend lokal/VPS Anda.
   - Tambahkan origin GitHub Pages ke `CORS_ORIGINS`:
     ```env
     CORS_ORIGINS=https://<username>.github.io,http://localhost:3000
     ```
   - Expose port `3001` backend lokal Anda melalui HTTPS tunnel (mis. **Cloudflare Tunnel**: `cloudflared tunnel --url http://127.0.0.1:3001`).
3. Buka halaman GitHub Pages Anda → klik tombol **Koneksi** → masukkan URL HTTPS tunnel & `WEB_API_TOKEN`. (Disimpan hanya di `localStorage` browser Anda, **tidak pernah** di-commit ke GitHub.)

---

## 🔌 Daftar Endpoint Control API

| Method | Endpoint | Fungsi |
|---|---|---|
| `GET` | `/api/health` | Cek server hidup & status kebutuhan token |
| `GET` | `/api/status` | Snapshot status bot, kuota, sesi, diagnostik browser |
| `GET` | `/api/logs?source=live\|service-output\|service-error` | Log live memori atau tail log service |
| `GET` | `/api/history?limit=50` | Riwayat `action_logs`, `replied_comments`, `interacted_posts` |
| `GET` | `/api/screenshots` | Daftar screenshot error di `./logs/` |
| `GET` | `/api/screenshots/:name` | Unduh gambar screenshot |
| `POST` | `/api/bot/start` | Aktifkan cron scheduler (opsional `{ "runImmediately": "post" \| "interact" }`) |
| `POST` | `/api/bot/stop` | Hentikan cron scheduler & batalkan timer jitter |
| `POST` | `/api/bot/post` | Trigger siklus Auto Post sekarang |
| `POST` | `/api/bot/interact` | Trigger siklus Like & Komen sekarang |

---

## 🛡️ Fitur Keamanan & Anti-Detection
1. **Hard Rate Limit:** Maksimal 5 post/hari, 20 like/hari, dan 10 komentar/hari (dihitung otomatis melalui SQLite).
2. **Active Hours (WIB):** Bot hanya aktif antara pukul 08:00 hingga 22:00 WIB (`Asia/Jakarta`).
3. **Simulasi Perilaku Manusia:** Jeda ketik acak per karakter (`humanType`), jeda acak di tanda baca, dan scroll bertahap (`humanScroll`).
4. **Random Jitter Delay:** Setiap jadwal pemicu ditambahkan penundaan acak agar pola tidak kaku.
5. **Auto Error Screenshot:** Screenshot otomatis disimpan ke `./logs/` saat selector gagal.
