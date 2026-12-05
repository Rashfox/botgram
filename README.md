# Niogram — Otomasi Akun Instagram (Social Experiment)

Aplikasi otomasi Instagram berbasis **Node.js (ES Modules)** menggunakan **Playwright Extra + Stealth Plugin** dan LLM untuk membuat caption, serta Waifu.best untuk mengambil dan mengunggah gambar SFW dengan atribusi artis dan tautan sumber.

---

## 📁 Struktur Direktori

```text
Niogram/
├── .env.example
├── .gitignore
├── package.json
├── README.md
├── niogram.db                 # Database SQLite (node:sqlite bawaan Node.js)
├── session.json                # Disimpan setelah login manual
├── logs/                      # Screenshot otomatis saat selector error
├── temp/                      # File unduhan gambar sementara sebelum di-upload
└── src/
    ├── config/
    │   ├── settings.js        # Konfigurasi limit dan jam aktif
    │   └── persona.js         # Prompt karakter AI Penjaga Arsip Eldoria
    ├── database/
    │   └── db.js              # Database SQLite (node:sqlite DatabaseSync)
    ├── services/
    │   ├── browserService.js  # Playwright + Stealth, humanType, scroll, session
    │   └── aiService.js       # Integrasi LLM dan sumber gambar Waifu.best
    ├── modules/
    │   ├── autoPost.js        # Modul otomatisasi upload & posting
    │   └── autoInteract.js    # Eksplorasi hashtag post sendiri, reply, dan like #cosplay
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
Salin file `.env.example` menjadi `.env`, lalu lengkapi kredensial API LLM:
```bash
cp .env.example .env
```
Isi variabel:
- `LLM_BASE_URL`: Endpoint LLM (OpenAI, OpenRouter `https://openrouter.ai/api/v1`, Ollama, dll.)
- `LLM_API_KEY`: Kunci API LLM Anda.
- `WAIFU_IMAGE_API_URL`: Endpoint gambar Waifu.best (default: `https://api.waifu.best/images`).

Gambar diminta dengan filter SFW; bot memprioritaskan gambar dengan jumlah favorit tinggi. Caption mencantumkan artis, tautan sumber, serta maksimal lima hashtag yang dibuat dari tag gambar API. Pastikan hak penggunaan dan ketentuan artis/sumber mengizinkan repost sebelum memublikasikan.
Gambar di luar rentang rasio Instagram dipasang utuh pada kanvas yang sesuai dengan latar blur agar tidak terpotong.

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
Saat bot dimulai ulang, bot hanya mendaftarkan cron job dan menunggu jadwal berikutnya; tidak ada posting atau interaksi langsung saat startup.

---

## 🛡️ Fitur Keamanan & Anti-Detection
1. **Hard Rate Limit:** Maksimal 5 post/hari, 20 like/hari, dan 10 komentar/hari (dihitung otomatis melalui SQLite).
2. **Active Hours (WIB):** Bot hanya aktif antara pukul 08:00 hingga 22:00 WIB (Asia/Jakarta).
3. **Simulasi Perilaku Manusia:** Jeda ketik acak per karakter (`humanType`), jeda acak di tanda baca, dan scroll bertahap (`humanScroll`).
4. **Random Jitter Delay:** Setiap jadwal pemicu ditambahkan penundaan acak (jitter) agar jeda antar aksi tidak dapat diprediksi.
5. **Auto Error Screenshot:** Jika terjadi perubahan selector UI oleh Instagram, screenshot layar disimpan secara otomatis ke folder `./logs/`.
6. **Interaksi hashtag:** Eksplorasi hanya memakai hashtag dari maksimal 20 caption post terbaru; like #cosplay dibatasi pada konten yang ditemukan di beranda atau Reels.
