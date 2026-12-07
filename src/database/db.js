const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { AsyncLocalStorage } = require('async_hooks');
require('dotenv').config();

const isRemoteTurso = Boolean(process.env.TURSO_DATABASE_URL && process.env.TURSO_DATABASE_URL.trim());

let client;
let resolvedDbPath = null;

if (isRemoteTurso) {
  const { createClient } = require('@libsql/client/http');
  let url = process.env.TURSO_DATABASE_URL.trim();
  if (url.startsWith('libsql://')) {
    url = 'https://' + url.slice('libsql://'.length);
  }
  client = createClient({
    url,
    authToken: process.env.TURSO_AUTH_TOKEN ? process.env.TURSO_AUTH_TOKEN.trim() : undefined
  });
} else {
  const { createClient } = require('@libsql/client');
  const dbPath = process.env.DB_PATH || path.join(__dirname, '../../data/database.sqlite');
  resolvedDbPath = path.resolve(dbPath);
  const dbDir = path.dirname(resolvedDbPath);
  if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true });
  }
  client = createClient({
    url: pathToFileURL(resolvedDbPath).href
  });
}

const txStorage = new AsyncLocalStorage();

function getExecutor() {
  return txStorage.getStore() || client;
}

function sanitizeValue(val) {
  if (val === undefined) return null;
  if (typeof val === 'boolean') return val ? 1 : 0;
  return val;
}

function normalizeArgs(params) {
  if (!params || params.length === 0) return [];
  if (params.length === 1) {
    const p = params[0];
    if (Array.isArray(p)) return p.map(sanitizeValue);
    if (p !== null && typeof p === 'object' && !(p instanceof Uint8Array) && !Buffer.isBuffer(p) && !(p instanceof Date)) {
      const named = {};
      for (const [k, v] of Object.entries(p)) named[k] = sanitizeValue(v);
      return named;
    }
  }
  return params.map(sanitizeValue);
}

function normalizeRow(row) {
  if (!row) return undefined;
  const obj = {};
  for (const key of Object.keys(row)) {
    if (/^\d+$/.test(key)) continue;
    const val = row[key];
    obj[key] = typeof val === 'bigint' ? Number(val) : val;
  }
  return obj;
}

const db = {
  isRemote: isRemoteTurso,
  dbPath: resolvedDbPath,
  rawClient: client,

  prepare(sql) {
    return {
      async get(...params) {
        const res = await getExecutor().execute({ sql, args: normalizeArgs(params) });
        if (!res.rows || res.rows.length === 0) return undefined;
        return normalizeRow(res.rows[0]);
      },
      async all(...params) {
        const res = await getExecutor().execute({ sql, args: normalizeArgs(params) });
        return (res.rows || []).map(normalizeRow);
      },
      async run(...params) {
        const res = await getExecutor().execute({ sql, args: normalizeArgs(params) });
        return {
          changes: Number(res.rowsAffected || 0),
          lastInsertRowid: res.lastInsertRowid !== undefined && res.lastInsertRowid !== null
            ? Number(res.lastInsertRowid)
            : 0
        };
      }
    };
  },

  transaction(asyncFn) {
    return async (...args) => {
      if (txStorage.getStore()) return await asyncFn(...args);
      const tx = await client.transaction('write');
      try {
        const result = await txStorage.run(tx, () => asyncFn(...args));
        await tx.commit();
        return result;
      } catch (err) {
        try { await tx.rollback(); } catch (e) {}
        throw err;
      }
    };
  },

  async close() {
    if (client && typeof client.close === 'function') client.close();
  }
};

let initPromise = null;

async function ensureBookTables() {
  // Fast-path trên Turso: chỉ 1 query kiểm tra xem 3 bảng sách đã tồn tại chưa
  try {
    const res = await client.execute(
      "SELECT COUNT(*) AS cnt FROM sqlite_master WHERE type='table' AND name IN ('book_progress', 'book_submissions', 'book_answer_overrides')"
    );
    if (Number(res.rows?.[0]?.cnt || 0) >= 3) {
      return;
    }
  } catch (e) {}

  // Chỉ tạo bổ sung bảng sách nếu chưa tồn tại (tuyệt đối không chạm dữ liệu hiện có)
  await client.batch([
    `CREATE TABLE IF NOT EXISTS book_progress (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      book_id TEXT NOT NULL DEFAULT 'toan9_tap1',
      exercise_id TEXT NOT NULL,
      answers_json TEXT DEFAULT '{}',
      completed_json TEXT DEFAULT '[]',
      flagged_json TEXT DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'in_progress',
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(user_id, book_id, exercise_id)
    )`,
    `CREATE TABLE IF NOT EXISTS book_submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      book_id TEXT NOT NULL DEFAULT 'toan9_tap1',
      exercise_id TEXT NOT NULL,
      chapter_idx INTEGER NOT NULL DEFAULT 0,
      exercise_title TEXT,
      answers_json TEXT DEFAULT '{}',
      grading_json TEXT DEFAULT '{}',
      auto_total INTEGER NOT NULL DEFAULT 0,
      auto_correct INTEGER NOT NULL DEFAULT 0,
      essay_count INTEGER NOT NULL DEFAULT 0,
      essay_answered INTEGER NOT NULL DEFAULT 0,
      teacher_score REAL DEFAULT NULL,
      teacher_feedback TEXT DEFAULT NULL,
      teacher_reviewed_at DATETIME DEFAULT NULL,
      teacher_id INTEGER DEFAULT NULL,
      submitted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(user_id, book_id, exercise_id)
    )`,
    `CREATE TABLE IF NOT EXISTS book_answer_overrides (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      book_id TEXT NOT NULL DEFAULT 'toan9_tap1',
      question_id TEXT NOT NULL,
      correct_answer_json TEXT,
      short_answer TEXT,
      solution TEXT,
      updated_by INTEGER DEFAULT NULL,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(book_id, question_id)
    )`
  ], 'write');
}

db.ready = function ready() {
  if (!initPromise) {
    initPromise = ensureBookTables().catch(err => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
};

module.exports = db;
