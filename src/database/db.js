import { DatabaseSync } from 'node:sqlite';
import path from 'path';

const db = new DatabaseSync('niogram.db');

// Aktifkan mode WAL untuk performa dan konkurensi
db.exec(`PRAGMA journal_mode = WAL;`);

// Inisialisasi skema tabel jika belum ada
db.exec(`
  CREATE TABLE IF NOT EXISTS action_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    action_type TEXT NOT NULL,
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
 * Mendapatkan jumlah aksi harian berdasarkan waktu lokal
 * @param {string} actionType
 * @returns {number}
 */
export function getDailyActionCount(actionType) {
  const stmt = db.prepare(`
    SELECT COUNT(*) as count 
    FROM action_logs 
    WHERE action_type = ? 
      AND date(created_at, 'localtime') = date('now', 'localtime')
  `);
  const row = stmt.get(actionType);
  return row ? Number(row.count) : 0;
}

/**
 * Mendapatkan hashtag dari caption maksimal 20 postingan terbaru.
 * @returns {string[]}
 */
export function getRecentPostedHashtags() {
  const rows = db.prepare(`
    SELECT details
    FROM action_logs
    WHERE action_type = 'post'
    ORDER BY id DESC
    LIMIT 20
  `).all();
  const hashtags = new Set();

  for (const row of rows) {
    const details = typeof row.details === 'string' ? row.details : '';
    for (const match of details.matchAll(/#([\p{L}\p{N}_]+)/gu)) {
      hashtags.add(match[1].toLowerCase());
    }
  }

  return [...hashtags];
}

/**
 * Mencatat riwayat aksi ke tabel action_logs
 * @param {string} actionType
 * @param {string|null} targetId
 * @param {string|object} details
 */
export function logAction(actionType, targetId = null, details = '') {
  const detailStr = typeof details === 'object' ? JSON.stringify(details) : String(details);
  const stmt = db.prepare(`
    INSERT INTO action_logs (action_type, target_id, details)
    VALUES (?, ?, ?)
  `);
  stmt.run(actionType, targetId, detailStr);
}

/**
 * Mengecek apakah komentar sudah pernah dibalas
 * @param {string} commentId
 * @returns {boolean}
 */
export function isCommentReplied(commentId) {
  const stmt = db.prepare('SELECT 1 FROM replied_comments WHERE comment_id = ?');
  const row = stmt.get(commentId);
  return Boolean(row);
}

/**
 * Menyimpan komentar yang sudah dibalas
 * @param {string} commentId
 * @param {string} postId
 * @param {string} author
 * @param {string} commentText
 * @param {string} replyText
 */
export function markCommentReplied(commentId, postId, author, commentText, replyText) {
  const stmt = db.prepare(`
    INSERT OR REPLACE INTO replied_comments (comment_id, post_id, author, comment_text, reply_text)
    VALUES (?, ?, ?, ?, ?)
  `);
  stmt.run(commentId, postId, author, commentText, replyText);
  logAction('comment_reply', commentId, { postId, author });
}

/**
 * Mengecek apakah postingan pernah diinteraksikan
 * @param {string} postId
 * @returns {{liked: boolean, commented: boolean}|null}
 */
export function getPostInteraction(postId) {
  const stmt = db.prepare('SELECT liked, commented FROM interacted_posts WHERE post_id = ?');
  const row = stmt.get(postId);
  if (!row) return null;
  return { liked: Boolean(row.liked), commented: Boolean(row.commented) };
}

/**
 * Menyimpan atau memperbarui status interaksi postingan
 * @param {string} postId
 * @param {string} hashtag
 * @param {boolean} liked
 * @param {boolean} commented
 */
export function recordPostInteraction(postId, hashtag = '', liked = false, commented = false) {
  const existing = getPostInteraction(postId);
  const newLiked = existing ? (existing.liked || liked) : liked;
  const newCommented = existing ? (existing.commented || commented) : commented;

  const stmt = db.prepare(`
    INSERT INTO interacted_posts (post_id, hashtag, liked, commented)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(post_id) DO UPDATE SET
      liked = excluded.liked,
      commented = excluded.commented
  `);
  stmt.run(postId, hashtag, newLiked ? 1 : 0, newCommented ? 1 : 0);
}

/**
 * Mengambil ringkasan kuota hari ini dan total historis untuk Web Dashboard
 */
export function getDashboardStats() {
  const postsToday = getDailyActionCount('post');
  const likesToday = getDailyActionCount('like');
  const commentRepliesToday = getDailyActionCount('comment_reply');
  const commentOutboundToday = getDailyActionCount('comment_outbound');
  const commentsToday = commentRepliesToday + commentOutboundToday;

  const totalsRows = db.prepare(`
    SELECT action_type, COUNT(*) as count, MAX(created_at) as last_at
    FROM action_logs
    GROUP BY action_type
  `).all();

  const totals = {
    post: { count: 0, lastAt: null },
    like: { count: 0, lastAt: null },
    comment_reply: { count: 0, lastAt: null },
    comment_outbound: { count: 0, lastAt: null },
  };

  for (const row of totalsRows) {
    if (totals[row.action_type]) {
      totals[row.action_type] = {
        count: Number(row.count),
        lastAt: row.last_at || null,
      };
    }
  }

  return {
    today: {
      posts: postsToday,
      likes: likesToday,
      comments: commentsToday,
      commentReplies: commentRepliesToday,
      commentOutbound: commentOutboundToday,
    },
    totals,
  };
}

/**
 * Mengambil daftar riwayat aksi terbaru
 * @param {number} [limit=50]
 */
export function getRecentActionLogs(limit = 50) {
  const safeLimit = Math.min(Math.max(1, Number(limit) || 50), 200);
  return db.prepare(`
    SELECT id, action_type, target_id, details, created_at
    FROM action_logs
    ORDER BY id DESC
    LIMIT ?
  `).all(safeLimit);
}

/**
 * Mengambil daftar komentar yang sudah dibalas terbaru
 * @param {number} [limit=50]
 */
export function getRecentRepliedComments(limit = 50) {
  const safeLimit = Math.min(Math.max(1, Number(limit) || 50), 200);
  return db.prepare(`
    SELECT comment_id, post_id, author, comment_text, reply_text, created_at
    FROM replied_comments
    ORDER BY created_at DESC
    LIMIT ?
  `).all(safeLimit);
}

/**
 * Mengambil daftar postingan yang pernah diinteraksikan
 * @param {number} [limit=50]
 */
export function getRecentInteractedPosts(limit = 50) {
  const safeLimit = Math.min(Math.max(1, Number(limit) || 50), 200);
  return db.prepare(`
    SELECT post_id, hashtag, liked, commented, created_at
    FROM interacted_posts
    ORDER BY created_at DESC
    LIMIT ?
  `).all(safeLimit);
}

export default db;
