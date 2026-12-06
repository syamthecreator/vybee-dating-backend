import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function createDatabase(dbPath = './data/videocall.sqlite') {
  if (dbPath !== ':memory:') {
    const dir = path.dirname(dbPath);
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS call_logs (
      id TEXT PRIMARY KEY,
      caller_id TEXT NOT NULL,
      callee_id TEXT NOT NULL,
      call_type TEXT NOT NULL DEFAULT 'video',
      status TEXT NOT NULL,
      started_at TEXT NOT NULL,
      answered_at TEXT,
      ended_at TEXT,
      FOREIGN KEY (caller_id) REFERENCES users(id),
      FOREIGN KEY (callee_id) REFERENCES users(id)
    );

    CREATE INDEX IF NOT EXISTS idx_call_logs_caller ON call_logs(caller_id, started_at DESC);
    CREATE INDEX IF NOT EXISTS idx_call_logs_callee ON call_logs(callee_id, started_at DESC);
  `);

  const callLogColumns = db.prepare('PRAGMA table_info(call_logs)').all();
  if (!callLogColumns.some((col) => col.name === 'call_type')) {
    db.exec("ALTER TABLE call_logs ADD COLUMN call_type TEXT NOT NULL DEFAULT 'video'");
  }

  return {
    raw: db,

    createUser({ id, username, displayName, passwordHash }) {
      const now = new Date().toISOString();
      const stmt = db.prepare(`
        INSERT INTO users (id, username, display_name, password_hash, created_at, last_seen_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      stmt.run(id, username, displayName, passwordHash, now, now);
      return this.findUserById(id);
    },

    findUserByUsername(username) {
      return db
        .prepare('SELECT id, username, display_name, password_hash, created_at, last_seen_at FROM users WHERE username = ?')
        .get(username);
    },

    findUserById(id) {
      return db
        .prepare('SELECT id, username, display_name, created_at, last_seen_at FROM users WHERE id = ?')
        .get(id);
    },

    listUsersExcept(userId) {
      return db
        .prepare('SELECT id, username, display_name, created_at, last_seen_at FROM users WHERE id != ? ORDER BY display_name ASC')
        .all(userId);
    },

    updateLastSeen(userId) {
      const now = new Date().toISOString();
      db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(now, userId);
    },

    createCallLog({ id, callerId, calleeId, callType = 'video', status = 'ringing' }) {
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO call_logs (id, caller_id, callee_id, call_type, status, started_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(id, callerId, calleeId, callType, status, now);
    },

    markCallAnswered(id) {
      const now = new Date().toISOString();
      db.prepare('UPDATE call_logs SET status = ?, answered_at = ? WHERE id = ?').run('active', now, id);
    },

    markCallEnded(id, status) {
      const now = new Date().toISOString();
      db.prepare('UPDATE call_logs SET status = ?, ended_at = ? WHERE id = ?').run(status, now, id);
    },

    getCallHistoryForUser(userId, limit = 50) {
      return db
        .prepare(`
          SELECT
            c.id,
            c.caller_id,
            c.callee_id,
            c.call_type,
            c.status,
            c.started_at,
            c.answered_at,
            c.ended_at,
            caller.username AS caller_username,
            caller.display_name AS caller_display_name,
            callee.username AS callee_username,
            callee.display_name AS callee_display_name
          FROM call_logs c
          JOIN users caller ON caller.id = c.caller_id
          JOIN users callee ON callee.id = c.callee_id
          WHERE c.caller_id = ? OR c.callee_id = ?
          ORDER BY c.started_at DESC
          LIMIT ?
        `)
        .all(userId, userId, limit);
    },

    close() {
      db.close();
    },
  };
}
