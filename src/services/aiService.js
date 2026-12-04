import axios from 'axios';
import fs from 'fs';
import path from 'path';
import { pipeline } from 'stream/promises';
import { SETTINGS } from '../config/settings.js';
import { PERSONA } from '../config/persona.js';

/**
 * Memanggil LLM endpoint yang kompatibel dengan format OpenAI /v1/chat/completions
 * @param {Array<{role: string, content: string}>} messages 
 * @param {object} [extraParams]
 * @returns {Promise<string>}
 */
async function callLLM(messages, extraParams = {}) {
  const url = `${SETTINGS.ai.llmBaseUrl.replace(/\/+$/, '')}/chat/completions`;
  const headers = {
    'Content-Type': 'application/json',
  };

  if (SETTINGS.ai.llmApiKey) {
    headers['Authorization'] = `Bearer ${SETTINGS.ai.llmApiKey}`;
  }

  const isGemini = SETTINGS.ai.llmBaseUrl.includes('generativelanguage.googleapis.com');
  const payload = {
    model: SETTINGS.ai.llmModel,
    messages,
    temperature: 0.85,
    max_tokens: 1500,
    ...(isGemini ? { reasoning_effort: SETTINGS.ai.llmModel.includes('2.5') ? 'none' : 'low' } : {}),
    ...extraParams
  };

  try {
    const res = await axios.post(url, payload, { headers, timeout: 60000 });
    return res.data?.choices?.[0]?.message?.content?.trim() || '';
  } catch (err) {
    const errorDetails = err.response?.data ? JSON.stringify(err.response.data) : err.message;
    throw new Error(`[AIService] Gagal memanggil endpoint LLM (${url}): ${errorDetails}`);
  }
}

/**
 * Mengambil gambar SFW populer dari Waifu.best beserta metadata atribusinya.
 * @returns {Promise<{filePath: string, image: object, artistName: string, caption: string}>}
 */
export async function fetchSfwRepostImage() {
  const url = SETTINGS.ai.imageApiUrl;
  let response;
  try {
    response = await axios.get(url, {
      params: { IsNsfw: 'False', Page: 1, PageSize: 50 },
      timeout: 30000
    });
  } catch (err) {
    const errorDetails = err.response?.data ? JSON.stringify(err.response.data) : err.message;
    throw new Error(`[AIService] Gagal mengambil gambar dari Waifu.best (${url}): ${errorDetails}`);
  }

  const images = response.data?.items;
  if (!Array.isArray(images)) {
    throw new Error('[AIService] Respons Waifu.best tidak berisi daftar gambar yang valid.');
  }

  const candidates = images.filter((image) =>
    image?.isNsfw === false &&
    typeof image.url === 'string' &&
    typeof image.source === 'string' &&
    image.artists?.some((artist) => typeof artist.name === 'string' && artist.name.trim()) &&
    ['.jpg', '.jpeg', '.png'].includes(String(image.extension).toLowerCase())
  );
  if (candidates.length === 0) {
    throw new Error('[AIService] Tidak ada gambar SFW dengan artis, sumber, dan format yang didukung.');
  }

  candidates.sort((a, b) => Number(b.favorites || 0) - Number(a.favorites || 0));
  const popularCandidates = candidates.slice(0, Math.min(10, candidates.length));
  const image = popularCandidates[Math.floor(Math.random() * popularCandidates.length)];
  const artistName = image.artists
    .map((artist) => artist.name?.trim())
    .filter(Boolean)
    .join(', ');
  const imageTags = (Array.isArray(image.tags) ? image.tags : [])
    .filter((tag) => typeof tag?.name === 'string' && tag.name.trim())
    .slice(0, 5);
  const tags = imageTags.map((tag) => tag.name.trim());
  const hashtags = Array.from(new Set(imageTags
    .map((tag) => {
      const source = typeof tag.slug === 'string' && tag.slug.trim() ? tag.slug : tag.name;
      return source.normalize('NFKC').replace(/[^\p{L}\p{N}_]/gu, '');
    })
    .filter(Boolean)))
    .map((tag) => `#${tag}`);
  const captionParts = [
    tags?.length ? `✨ ${tags.join(' · ')}` : '✨ Temuan ilustrasi hari ini',
    `🎨 Artis: ${artistName}`,
    `🔗 Sumber: ${image.source}`
  ];
  if (hashtags.length) {
    captionParts.push(hashtags.join(' '));
  }
  const caption = captionParts.join('\n\n');

  const tempDir = path.resolve('./temp');
  if (!fs.existsSync(tempDir)) {
    fs.mkdirSync(tempDir, { recursive: true });
  }

  const imageUrl = new URL(image.url);
  if (imageUrl.protocol !== 'https:') {
    throw new Error('[AIService] URL gambar dari Waifu.best harus menggunakan HTTPS.');
  }
  const extension = String(image.extension).toLowerCase();
  const filePath = path.join(tempDir, `waifu_${image.id || Date.now()}${extension}`);

  try {
    const imageResponse = await axios.get(imageUrl.toString(), {
      responseType: 'stream',
      timeout: 60000
    });
    await pipeline(imageResponse.data, fs.createWriteStream(filePath));
  } catch (err) {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
    const errorDetails = err.response?.data ? JSON.stringify(err.response.data) : err.message;
    throw new Error(`[AIService] Gagal mengunduh gambar Waifu.best: ${errorDetails}`);
  }

  console.log(`[AIService] Gambar SFW #${image.id} diunduh; favorit: ${image.favorites || 0}, artis: ${artistName}`);
  return { filePath, image, artistName, caption };
}

/**
 * Menghasilkan balasan komentar yang kontekstual dan sesuai persona
 * @param {string} postContext Teks konteks caption atau deskripsi postingan
 * @param {string} userComment Komentar netizen yang ingin dibalas
 * @returns {Promise<string>}
 */
export async function generateReply(postContext, userComment) {
  const prompt = `
Konteks Postingan: "${postContext}"
Komentar Netizen: "${userComment}"

Tugas:
Balas komentar netizen tersebut sebagai Penjaga Arsip Eldoria.
Aturan respon:
1. Singkat (1-3 kalimat saja).
2. Santai, ramah, gunakan slang Indonesia (misal: "wkwk", "bener bang", "sepuh mah beda", "waduh") secara luwes.
3. Tetap pertahankan nuansa misterius/magis dunia fantasi dan pancing rasa penasaran netizen.
4. Balas langsung teksnya saja tanpa tanda kutip di awal/akhir dan tanpa pengantar apapun.
`;

  const messages = [
    { role: 'system', content: PERSONA.systemPrompt },
    { role: 'user', content: prompt }
  ];

  const reply = await callLLM(messages, { max_tokens: 300, temperature: 0.8 });
  return reply.replace(/^["']|["']$/g, '').trim();
}
