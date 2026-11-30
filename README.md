# Niogram — Otomasi Akun Instagram Fantasi (Social Experiment)

Aplikasi otomasi Instagram berbasis **Node.js (ES Modules)** menggunakan **Playwright Extra + Stealth Plugin** dan AI (LLM & Image Generation) untuk menjalankan eksperimen sosial bertema dunia fantasi Eldoria yang dikelola penuh oleh AI.

---

## 📁 Struktur Direktori

```text
Niogram/
├── .env.example
├── .gitignore
├── package.json
├── README.md
├── session.json                # Disimpan setelah login manual
├── data/
│   └── bot.sqlite             # Database SQLite untuk tracking riwayat interaksi
├── logs/                      # Screenshot otomatis saat selector error
├── temp/                      # File unduhan gambar sementara sebelum di-upload
└── src/
    ├── config/
    │   ├── settings.js        # Konfigurasi limit, hashtag target, dan jam aktif
    │   └── persona.js         # Prompt karakter AI Penjaga Arsip Eldoria
    ├── database/
    │   └── db.js              # Database SQLite (better-sqlite3) & helper query
    ├── services/
    │   ├── browserService.js  # Playwright + Stealth, humanType, scroll, session
    │   └── aiService.js       # Integrasi OpenAI/LLM endpoint & Image Generator
    ├── modules/
    │   ├── autoPost.js        # Modul otomatisasi upload & posting
    │   └── autoInteract.js    # Modul like, reply komentar sendiri & hashtag
    ├── loginHelper.js         # Tool login manual pertama kali (melewati 2FA/Captcha)
    └── index.js               # Orchestrator scheduler (node-cron + random jitter)
```

---

## 🚀 Panduan Penggunaan

### 1. Instalasi Dependensi
```bash
npm install
npx playwright install chromium
```

### 2. Konfigurasi Lingkungan (`.env`)
Salin file `.env.example` menjadi `.env`, lalu lengkapi kredensial API LLM & Image Generator:
```bash
cp .env.example .env
```
Isi variabel:
- `LLM_BASE_URL`: Endpoint LLM (OpenAI, OpenRouter `https://openrouter.ai/api/v1`, Ollama, dll.)
- `LLM_API_KEY`: Kunci API LLM Anda.
- `IMAGE_GEN_BASE_URL` & `IMAGE_GEN_API_KEY`: Endpoint generator gambar.

### 3. Login Pertama Kali (Menyimpan `session.json`)
Jalankan skrip bantuan login:
```bash
npm run login
```
1. Jendela browser Chromium akan terbuka secara otomatis mengarah ke halaman login Instagram.
2. Masukkan akun Instagram, selesaikan verifikasi 2FA atau Captcha jika diminta sampai masuk ke Feed.
3. Tekan **[ENTER]** di terminal untuk mengekstrak dan menyimpan cookies/state ke file `session.json`.

### 4. Menjalankan Bot
```bash
npm start
```

---

## 🛡️ Fitur Keamanan & Anti-Detection
1. **Hard Rate Limit:** Maksimal 2 post/hari, 20 like/hari, dan 10 komentar/hari (dihitung otomatis melalui SQLite).
2. **Active Hours (WIB):** Bot hanya aktif antara pukul 08:00 hingga 22:00 WIB (Asia/Jakarta).
3. **Simulasi Perilaku Manusia:** Jeda ketik acak per karakter (`humanType`), jeda acak di tanda baca, dan scroll bertahap (`humanScroll`).
4. **Random Jitter Delay:** Setiap jadwal pemicu ditambahkan penundaan acak (jitter) agar jeda antar aksi tidak dapat diprediksi.
5. **Auto Error Screenshot:** Jika terjadi perubahan selector UI oleh Instagram, screenshot layar disimpan secara otomatis ke folder `./logs/`.
