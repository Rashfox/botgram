import axios from 'axios';
import fs from 'fs';
import path from 'path';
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

  const payload = {
    model: SETTINGS.ai.llmModel,
    messages,
    temperature: 0.85,
    max_tokens: 1000,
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
 * Menghasilkan konsep adegan fantasi, prompt gambar detail, dan caption interaktif Indonesia
 * @returns {Promise<{concept: string, imagePrompt: string, caption: string}>}
 */
export async function generateFantasyPost() {
  const prompt = `
Tugas: Buatkan konten postingan Instagram baru untuk akun bertema dunia fantasi Eldoria.
Karaktermu: ${PERSONA.systemPrompt}

Output HARUS dalam format JSON valid murni tanpa markdown triple backticks. Format JSON:
{
  "concept": "Judul/konsep singkat adegan fantasi (Bahasa Indonesia)",
  "imagePrompt": "A highly detailed, cinematic digital art prompt in English for text-to-image generator. Vibrant lighting, ethereal, atmospheric fantasy aesthetic, trending on ArtStation, 8k resolution, no human faces cropped, mystical.",
  "caption": "Caption berbahasa Indonesia yang santai, menggunakan bahasa gaul/slang netizen Indonesia sewajarnya (wkwk, bjir/anjir, bang, sepuh, dll.), menceritakan fenomena/temuan misterius di dunia Eldoria, diakhiri dengan pertanyaan seru yang memancing netizen berkomentar dan berdiskusi. Sertakan 5-8 hashtag relevan di akhir."
}
`;

  const messages = [
    { role: 'system', content: PERSONA.systemPrompt },
    { role: 'user', content: prompt }
  ];

  const responseText = await callLLM(messages);

  try {
    // Bersihkan kemungkinan pembungkus code block ```json ... ```
    const cleanedJson = responseText
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    return JSON.parse(cleanedJson);
  } catch (err) {
    console.error('[AIService] Gagal mem-parse JSON hasil generateFantasyPost, respons mentah:\n', responseText);
    throw new Error(`Format JSON tidak valid dari LLM: ${err.message}`);
  }
}

/**
 * Menghasilkan gambar via OpenAI / Compatible Image Generation Endpoint lalu menyimpannya ke ./temp
 * @param {string} prompt 
 * @returns {Promise<string>} File path dari gambar yang diunduh
 */
export async function generateImage(prompt) {
  const tempDir = path.resolve('./temp');
  if (!fs.existsSync(tempDir)) {
    fs.mkdirSync(tempDir, { recursive: true });
  }

  const timestamp = Date.now();
  const filePath = path.join(tempDir, `post_${timestamp}.jpg`);

  const url = `${SETTINGS.ai.imageGenBaseUrl.replace(/\/+$/, '')}/images/generations`;
  const headers = {
    'Content-Type': 'application/json',
  };

  if (SETTINGS.ai.imageGenApiKey) {
    headers['Authorization'] = `Bearer ${SETTINGS.ai.imageGenApiKey}`;
  }

  const payload = {
    model: SETTINGS.ai.imageGenModel,
    prompt: prompt,
    n: 1,
    size: '1024x1024',
    response_format: 'url'
  };

  console.log(`[AIService] Meminta pembuatan gambar dengan prompt: "${prompt.slice(0, 80)}..."`);
  const res = await axios.post(url, payload, { headers, timeout: 120000 });
  const imageUrl = res.data?.data?.[0]?.url;

  if (!imageUrl) {
    // Beberapa provider mengembalikan b64_json
    const b64 = res.data?.data?.[0]?.b64_json;
    if (b64) {
      fs.writeFileSync(filePath, Buffer.from(b64, 'base64'));
      console.log(`[AIService] Gambar b64 berhasil disimpan di: ${filePath}`);
      return filePath;
    }
    throw new Error('[AIService] Tidak ditemukan URL atau base64 gambar dalam respons API Image.');
  }

  // Unduh gambar dari URL
  console.log('[AIService] Mengunduh gambar hasil generasi...');
  const imageStream = await axios.get(imageUrl, { responseType: 'stream', timeout: 60000 });
  await new Promise((resolve, reject) => {
    const writer = fs.createWriteStream(filePath);
    imageStream.data.pipe(writer);
    writer.on('finish', resolve);
    writer.on('error', reject);
  });

  console.log(`[AIService] Gambar berhasil diunduh dan disimpan di: ${filePath}`);
  return filePath;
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

  const reply = await callLLM(messages, { max_tokens: 150, temperature: 0.8 });
  return reply.replace(/^["']|["']$/g, '').trim();
}
