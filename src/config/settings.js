import dotenv from 'dotenv';
dotenv.config();

export const SETTINGS = {
  // Batas harian aman (Hard Rate Limits)
  limits: {
    maxPostsPerDay: parseInt(process.env.MAX_POSTS_PER_DAY || '5', 10),
    maxLikesPerDay: parseInt(process.env.MAX_LIKES_PER_DAY || '20', 10),
    maxCommentsPerDay: parseInt(process.env.MAX_COMMENTS_PER_DAY || '10', 10),
    commentProbability: parseFloat(process.env.COMMENT_PROBABILITY || '0.5'), // 50% kemungkinan komentar saat eksplorasi
  },

  // Jam aktif bot (WIB / Asia/Jakarta)
  schedule: {
    timezone: process.env.TIMEZONE || 'Asia/Jakarta',
    startHour: parseInt(process.env.START_HOUR || '8', 10),
    endHour: parseInt(process.env.END_HOUR || '22', 10),
  },

  // Identitas Profil Instagram (untuk tautan monitoring di web)
  profile: {
    username: (process.env.IG_USERNAME || 'nio.elav').replace(/^@/, '').trim(),
    url: (process.env.IG_PROFILE_URL || '').trim()
      || `https://www.instagram.com/${(process.env.IG_USERNAME || 'nio.elav').replace(/^@/, '').trim()}/`,
  },

  // Konfigurasi Browser
  browser: {
    headless: process.env.HEADLESS === 'true',
    viewport: { width: 1366, height: 768 },
    sessionPath: './session.json',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  },

  // Konfigurasi Web Control API
  api: {
    enabled: process.env.ENABLE_WEB_API !== 'false',
    host: process.env.API_HOST || '127.0.0.1',
    port: parseInt(process.env.API_PORT || '3001', 10),
    token: (process.env.WEB_API_TOKEN || '').trim(),
    corsOrigins: (process.env.CORS_ORIGINS || 'http://localhost:3000,http://127.0.0.1:3000')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
  },

  // Konfigurasi API LLM & sumber gambar
  ai: {
    llmBaseUrl: process.env.LLM_BASE_URL || 'https://api.openai.com/v1',
    llmApiKey: process.env.LLM_API_KEY || '',
    llmModel: process.env.LLM_MODEL || 'gpt-4o-mini',
    imageApiUrl: process.env.WAIFU_IMAGE_API_URL || 'https://api.waifu.best/images',
  }
};
