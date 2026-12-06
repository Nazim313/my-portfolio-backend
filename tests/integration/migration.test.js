import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import mysql from 'mysql2/promise';
import { parseConfig } from '../../src/config/env.js';
import { definitions,parseContent } from '../../src/validators/content.js';

test('upgrade migration and backup restore preserve publication history, snapshots and media',{ skip: process.env.RUN_MIGRATION_TESTS !== '1' },async () => {
  const config = parseConfig(process.env);
  assert.equal(config.NODE_ENV,'test');assert.match(config.DB_NAME,/^[a-zA-Z0-9_]+_test$/);
  const token = crypto.randomBytes(6).toString('hex');
  const names = [`portfolio_migration_${token}_test`,`portfolio_restore_${token}_test`];
  const connection = await mysql.createConnection({ host: config.DB_HOST,port: config.DB_PORT,socketPath: config.DB_SOCKET,user: config.DB_USER,password: config.DB_PASSWORD,dateStrings: true });
  const created = [];
  const temp = await fs.mkdtemp(path.join(os.tmpdir(),'nazim-migration-backup-'));
  const migrationRoot = new URL('../../../database/migrations/',import.meta.url);
  async function apply(name) {
    const sql = await fs.readFile(new URL(name,migrationRoot),'utf8');
    for (const statement of sql.split(';').map(part => part.trim()).filter(Boolean)) await connection.query(statement);
  }
  try {
    await connection.query(`CREATE DATABASE ${names[0]} CHARACTER SET utf8mb4`);created.push(names[0]);
    await connection.query(`USE ${names[0]}`);
    for (const name of ['001_initial.sql','002_long_form_text.sql','003_blog_seo.sql']) await apply(name);
    await connection.execute("INSERT INTO administrators (id,email,password_hash) VALUES (1,'migration@example.test','synthetic-test-hash')");
    await connection.execute("INSERT INTO media (id,filename,original_name,mime_type,size_bytes,created_by) VALUES (1,'00000000-0000-0000-0000-000000000001.webp','portrait.webp','image/webp',12,1),(2,'00000000-0000-0000-0000-000000000002.pdf','resume.pdf','application/pdf',24,1)");
    const entries = {};
    async function entry(kind,slug,{ publishedAt = null,published = true,audits = [],fields = {} } = {}) {
      const input = kind === 'profile' ? { full_name: 'Synthetic profile',headline: 'Existing headline',photo_id: 1,resume_id: 2 } : { title: slug,...(kind === 'blog' ? { body: 'Original published article.' } : {}) };
      const document = parseContent(kind,{ slug,...input,...fields });
      if (kind === 'projects') for (const key of ['role','challenge','solution','outcomes']) delete document[key];
      const [insert] = await connection.execute('INSERT INTO content_entries (kind,slug,published_at) VALUES (?,?,?)',[kind,slug,publishedAt]);
      const keys = Object.keys(definitions[kind].fields).filter(key => Object.hasOwn(document,key));
      await connection.execute(`INSERT INTO ${definitions[kind].table} (entry_id,${keys.join(',')}) VALUES (${['?',...keys.map(() => '?')].join(',')})`,[insert.insertId,...keys.map(key => document[key])]);
      const [revision] = await connection.execute('INSERT INTO content_revisions (entry_id,document,created_by) VALUES (?,?,1)',[insert.insertId,JSON.stringify(document)]);
      if (published) await connection.execute('UPDATE content_entries SET published_revision_id=?,published_slug=? WHERE id=?',[revision.insertId,slug,insert.insertId]);
      if (kind === 'profile') await connection.execute('INSERT INTO revision_media (revision_id,media_id) VALUES (?,1),(?,2)',[revision.insertId,revision.insertId]);
      for (const date of audits) await connection.execute("INSERT INTO audit_log (admin_id,entry_id,action,created_at) VALUES (1,?,'publish',?)",[insert.insertId,date]);
      entries[slug] = insert.insertId;
    }
    await entry('blog','republished',{ publishedAt: '2026-09-20 12:00:00.000',audits: ['2026-01-01 10:00:00.000','2026-09-20 12:00:00.000'] });
    await entry('blog','unpublished',{ published: false,audits: ['2026-02-01 10:00:00.000'] });
    await entry('projects','never-published',{ published: false });
    await entry('projects','no-audit',{ publishedAt: '2026-03-01 10:00:00.000' });
    await entry('profile','profile',{ publishedAt: '2025-01-01 10:00:00.000',audits: ['2026-04-01 10:00:00.000'] });
    const [before] = await connection.query('SELECT id,entry_id,document FROM content_revisions ORDER BY id');
    const [mediaBefore] = await connection.query('SELECT * FROM media ORDER BY id');
    const [referencesBefore] = await connection.query('SELECT * FROM revision_media ORDER BY revision_id,media_id');
    const credentials = config.DB_SOCKET ? [`--socket=${config.DB_SOCKET}`] : [`--host=${config.DB_HOST}`,`--port=${config.DB_PORT}`];
    credentials.push(`--user=${config.DB_USER}`);
    const environment = { ...process.env,MYSQL_PWD: config.DB_PASSWORD };
    const backup = spawnSync('mariadb-dump',[...credentials,'--single-transaction','--skip-comments','--skip-add-locks',names[0]],{ env: environment,maxBuffer: 8*1024*1024 });
    assert.equal(backup.status,0,'Synthetic database backup must complete');
    await fs.writeFile(path.join(temp,'pre-upgrade.sql'),backup.stdout,{ mode: 0o600 });
    await connection.query(`CREATE DATABASE ${names[1]} CHARACTER SET utf8mb4`);created.push(names[1]);
    const restore = spawnSync('mariadb',[...credentials,names[1]],{ env: environment,input: backup.stdout,maxBuffer: 8*1024*1024 });
    assert.equal(restore.status,0,'Synthetic database restore must complete');
    for (const name of names) {
      await connection.query(`USE ${name}`);await apply('004_portfolio_upgrade.sql');
      const [after] = await connection.query('SELECT id,entry_id,document FROM content_revisions ORDER BY id');assert.deepEqual(after,before);
      const [mediaAfter] = await connection.query('SELECT * FROM media ORDER BY id');assert.deepEqual(mediaAfter,mediaBefore);
      const [referencesAfter] = await connection.query('SELECT * FROM revision_media ORDER BY revision_id,media_id');assert.deepEqual(referencesAfter,referencesBefore);
      const [records] = await connection.query('SELECT id,published_revision_id,published_at,published_updated_at FROM content_entries');
      const bySlug = Object.fromEntries(Object.entries(entries).map(([slug,id]) => [slug,records.find(record => record.id === id)]));
      assert.equal(bySlug.republished.published_at,'2026-01-01 10:00:00.000');assert.equal(bySlug.republished.published_updated_at,'2026-09-20 12:00:00.000');assert.ok(bySlug.republished.published_revision_id);
      assert.equal(bySlug.unpublished.published_at,'2026-02-01 10:00:00.000');assert.equal(bySlug.unpublished.published_revision_id,null);
      assert.equal(bySlug['never-published'].published_at,null);assert.equal(bySlug['never-published'].published_updated_at,null);
      assert.equal(bySlug['no-audit'].published_at,'2026-03-01 10:00:00.000');assert.equal(bySlug['no-audit'].published_updated_at,'2026-03-01 10:00:00.000');
      assert.equal(bySlug.profile.published_at,'2025-01-01 10:00:00.000');assert.equal(bySlug.profile.published_updated_at,'2026-04-01 10:00:00.000');
      const [projects] = await connection.query('SELECT role,challenge,solution,outcomes FROM projects');
      for (const project of projects) assert.deepEqual(Object.values(project),['','','','']);
    }
  } finally {
    for (const name of created.reverse()) await connection.query(`DROP DATABASE ${name}`);
    await connection.end();await fs.rm(temp,{ recursive: true,force: true });
  }
});
