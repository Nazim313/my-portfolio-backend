import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseConfig } from '../src/config/env.js';
import { createPool } from '../src/db/pool.js';
const pool = createPool(parseConfig(process.env));
const db = await pool.getConnection();
try {
  const [[lock]] = await db.query("SELECT GET_LOCK('portfolio_migrations',30) AS acquired");
  if (!lock.acquired) throw new Error('Another migration is running');
  await db.query('CREATE TABLE IF NOT EXISTS schema_migrations (name VARCHAR(200) PRIMARY KEY,checksum CHAR(64) NOT NULL,applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB');
  const root = fileURLToPath(new URL('../../database/migrations/',import.meta.url));
  for (const name of (await fs.readdir(root)).filter(n => /^\d+.*\.sql$/.test(n)).sort()) {
    const sql = await fs.readFile(path.join(root,name),'utf8');
    const checksum = crypto.createHash('sha256').update(sql).digest('hex');
    const [[applied]] = await db.execute('SELECT checksum FROM schema_migrations WHERE name=?',[name]);
    if (applied) { if (applied.checksum !== checksum) throw new Error(`Applied migration modified: ${name}`); continue; }
    // MySQL DDL commits implicitly: always back up first; failed DDL requires operator repair.
    for (const statement of sql.split(';').map(s => s.trim()).filter(Boolean)) await db.query(statement);
    await db.execute('INSERT INTO schema_migrations (name,checksum) VALUES (?,?)',[name,checksum]);
    console.log(`Applied ${name}`);
  }
} finally { await db.query("SELECT RELEASE_LOCK('portfolio_migrations')"); db.release(); await pool.end(); }
