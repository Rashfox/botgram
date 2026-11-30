import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';

const dbDirectory = path.resolve('./data');
if (!fs.existsSync(dbDirectory)) {
  fs.mkdirSync(dbDirectory, { recursive: true });
}

const db = new Database(path.join(dbDirectory, 'bot.sqlite'));

// Aktifkan mode WAL untuk konkurensi performa tinggi
db.pragma('journal_mode = WAL');

// Buat skema tabel jika belum tersedia
db.exec(`
  CREATE TABLE IF NOT EXISTS action_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    action_type TEXT NOT NULL, -- 'post', 'like', 'comment_reply', 'comment_outbound'
    target_id TEXT,
    details TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS replied_comments (
    comment_id TEXT PRIMARY KEY,
    post_id TEXT,
    author TEXT,
    comment_text TEXT,
    reply_text TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS interacted_posts (
    post_id TEXT PRIMARY KEY,
    hashtag TEXT,
    liked INTEGER DEFAULT 0,
    commented INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);

/**
 * Mendapatkan jumlah aksi yang dilakukan hari ini (WIB / UTC disesuaikan)
 * @param {string} actionType
 * @returns {number}
 */
export function getDailyActionCount(actionType) {
  const row = db.prepare(`
    SELECT COUNT(*) as count 
    FROM action_logs 
    WHERE action_type = ? 
      AND date(created_at, 'localtime') = date('now', 'localtime')
  `).get(actionType);
  return row ? row.count : 0;
}

/**
 * Mencatat riwayat aksi ke tabel action_logs
 * @param {string} actionType
 * @param {string} targetId
 * @param {string|object} details
 */
export function logAction(actionType, targetId = null, details = '') {
  const detailStr = typeof details === 'object' ? JSON.stringify(details) : String(details);
  db.prepare(`
    INSERT INTO action_logs (action_type, target_id, details)
    VALUES (?, ?, ?)
  `).run(actionType, targetId, detailStr);
}

/**
 * Mengecek apakah komentar sudah pernah dibalas
 * @param {string} commentId
 * @returns {boolean}
 */
export function isCommentReplied(commentId) {
  const row = db.prepare('SELECT 1 FROM replied_comments WHERE comment_id = ?').get(commentId);
  return Boolean(row);
}

/**
 * Menyimpan data komentar yang telah dibalas
 * @param {string} commentId
 * @param {string} postId
 * @param {string} author
 * @param {string} commentText
 * @param {string} replyText
 */
export function markCommentReplied(commentId, postId, author, commentText, replyText) {
  db.prepare(`
    INSERT OR REPLACE INTO replied_comments (comment_id, post_id, author, comment_text, reply_text)
    VALUES (?, ?, ?, ?, ?)
  `).run(commentId, postId, author, commentText, replyText);
  logAction('comment_reply', commentId, { postId, author });
}

/**
 * Mengecek status interaksi terhadap postingan tertentu
 * @param {string} postId
 * @returns {{liked: boolean, commented: boolean}|null}
 */
export function getPostInteraction(postId) {
  const row = db.prepare('SELECT liked, commented FROM interacted_posts WHERE post_id = ?').get(postId);
  if (!row) return null;
  return { liked: Boolean(row.liked), commented: Boolean(row.commented) };
}

/**
 * Menyimpan catatan postingan yang telah di-like atau dikomentari
 * @param {string} postId
 * @param {string} hashtag
 * @param {boolean} liked
 * @param {boolean} commented
 */
export function recordPostInteraction(postId, hashtag = '', liked = false, commented = false) {
  const existing = getPostInteraction(postId);
  const newLiked = existing ? (existing.liked || liked) : liked;
  const newCommented = existing ? (existing.commented || commented) : commented;

  db.prepare(`
    INSERT INTO interacted_posts (post_id, hashtag, liked, commented)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(post_id) DO UPDATE SET
      liked = excluded.liked,
      commented = excluded.commented
  `).run(postId, hashtag, newLiked ? 1 : 0, newCommented ? 1 : 0);
}

export default db;
