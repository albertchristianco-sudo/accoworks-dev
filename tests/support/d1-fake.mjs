// A small in-memory stand-in for a Cloudflare D1 binding, backed by Node's
// built-in SQLite. It runs the real migration files, so the SQL the Forge API
// sends is checked against the same schema production gets. Only the D1 calls
// the API uses are implemented: prepare().bind(), first(), all(), run() and
// batch() (all or nothing, like D1).
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const MIGRATIONS = new URL('../../migrations/', import.meta.url);

class Statement {
  constructor(db, sql, args = []) { this.db = db; this.sql = sql; this.args = args; }
  bind(...args) { return new Statement(this.db, this.sql, args); }
  #stmt() { return this.db.prepare(this.sql); }
  async first(column) {
    const row = this.#stmt().get(...this.args);
    if (!row) return null;
    const plain = { ...row };
    return column ? plain[column] : plain;
  }
  async all() {
    return { success: true, results: this.#stmt().all(...this.args).map((r) => ({ ...r })) };
  }
  async run() {
    const stmt = this.#stmt();
    // A statement with RETURNING hands rows back through run() in D1 too.
    if (/\breturning\b/i.test(this.sql)) {
      const results = stmt.all(...this.args).map((r) => ({ ...r }));
      return { success: true, results, meta: { changes: results.length } };
    }
    const info = stmt.run(...this.args);
    return { success: true, results: [], meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) } };
  }
}

export function createD1(migrationCount) {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync(MIGRATIONS).filter((n) => n.endsWith('.sql')).sort().slice(0, migrationCount)) {
    db.exec(readFileSync(new URL(f, MIGRATIONS), 'utf8'));
  }
  return {
    raw: db,
    prepare(sql) { return new Statement(db, sql); },
    async exec(sql) { db.exec(sql); return { count: 1 }; },
    async batch(statements) {
      db.exec('BEGIN');
      try {
        const out = [];
        for (const s of statements) out.push(await s.run());
        db.exec('COMMIT');
        return out;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
  };
}
