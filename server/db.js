import Database from "better-sqlite3"
import { hashPassword } from "./services/auth.js"

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  full_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin', 'user')),
  active INTEGER NOT NULL DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  page_path TEXT NOT NULL,
  page_title TEXT NOT NULL,
  comment TEXT NOT NULL,
  reason TEXT,
  reported_by INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'resolved')),
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  resolved_at DATETIME,
  FOREIGN KEY (reported_by) REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS deployments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  git_commit TEXT NOT NULL,
  summary TEXT NOT NULL,
  triggered_by INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('success', 'failed', 'rolled_back')),
  log_output TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (triggered_by) REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS imports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL,
  target_path TEXT NOT NULL,
  imported_by INTEGER NOT NULL,
  images_count INTEGER NOT NULL DEFAULT 0,
  warnings_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK(status IN ('success', 'failed')),
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (imported_by) REFERENCES users(id)
);
`

export function openDb(path, initialAdminPassword) {
  const db = new Database(path)
  db.pragma("journal_mode = WAL")
  db.pragma("foreign_keys = ON")
  db.exec(SCHEMA)
  // Bancos criados antes do motivo do reporte ganham a coluna.
  if (!db.prepare("PRAGMA table_info(reports)").all().some((c) => c.name === "reason")) {
    db.exec("ALTER TABLE reports ADD COLUMN reason TEXT")
  }

  if (db.prepare("SELECT COUNT(*) AS n FROM users").get().n === 0) {
    if (!initialAdminPassword || initialAdminPassword.length < 8 || initialAdminPassword.startsWith("trocar")) {
      throw new Error("Banco sem usuários: defina INITIAL_ADMIN_PASSWORD (mín. 8 caracteres) no .env")
    }
    db.prepare(
      "INSERT INTO users (username, full_name, password_hash, role) VALUES ('admin', 'Administrador', ?, 'admin')",
    ).run(hashPassword(initialAdminPassword))
    console.warn("[palacio-docs] Usuário 'admin' criado com INITIAL_ADMIN_PASSWORD. Troque a senha imediatamente.")
  }
  return db
}
