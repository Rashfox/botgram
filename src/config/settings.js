import dotenv from 'dotenv';
dotenv.config();

export const SETTINGS = {
  // Batas harian aman (Hard Rate Limits)
  limits: {
    maxPostsPerDay: parseInt(process.env.MAX_POSTS_PER_DAY || '2', 10),
    maxLikesPerDay: parseInt(process.env.MAX_LIKES_PER_DAY || '20', 10),
    maxCommentsPerDay: parseInt(process.env.MAX_COMMENTS_PER_DAY || '10', 10),
    commentProbability: parseFloat(process.env.COMMENT_PROBABILITY || '0.5'), // 50% kemungkinan komentar saat eksplorasi
  },

  // Target Hashtags untuk eksplorasi dan interaksi
  targetHashtags: [
    'fantasi',
    'ilustrasi',
    'ceritafantasi',
    'artindonesia',
    'digitalartindo',
    'komikindonesia',
    'fantasynovel'
  ],

  // Jam aktif bot (WIB / Asia/Jakarta)
  schedule: {
    timezone: process.env.TIMEZONE || 'Asia/Jakarta',
    startHour: parseInt(process.env.START_HOUR || '8', 10),
    endHour: parseInt(process.env.END_HOUR || '22', 10),
  },

  // Konfigurasi Browser
  browser: {
    headless: process.env.HEADLESS === 'true',
    viewport: { width: 1366, height: 768 },
    sessionPath: './session.json',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  },

  // Konfigurasi API LLM & Image Generation
  ai: {
    llmBaseUrl: process.env.LLM_BASE_URL || 'https://api.openai.com/v1',
    llmApiKey: process.env.LLM_API_KEY || '',
    llmModel: process.env.LLM_MODEL || 'gpt-4o-mini',
    imageGenBaseUrl: process.env.IMAGE_GEN_BASE_URL || 'https://api.openai.com/v1',
    imageGenApiKey: process.env.IMAGE_GEN_API_KEY || process.env.LLM_API_KEY || '',
    imageGenModel: process.env.IMAGE_GEN_MODEL || 'dall-e-3',
  }
};
