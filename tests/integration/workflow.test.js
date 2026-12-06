import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import bcrypt from 'bcryptjs';
import sharp from 'sharp';
import request from 'supertest';
import { parseConfig } from '../../src/config/env.js';
import { createPool } from '../../src/db/pool.js';
import { createApp } from '../../src/app.js';
import { hashToken } from '../../src/services/auth.js';

test('real database authentication, CMS and media workflow',{ skip: process.env.RUN_DB_TESTS !== '1' },async t => {
  const config = parseConfig(process.env);
  assert.equal(config.NODE_ENV,'test','Integration workflows may only run with NODE_ENV=test');
  assert.match(config.DB_NAME,/_test$/,'Use a dedicated database ending in _test');
  config.storage = await fs.mkdtemp(path.join(os.tmpdir(),'nazim-media-test-'));
  const pool = createPool(config);
  const [[timezone]] = await pool.query('SELECT @@session.time_zone AS zone');
  assert.equal(timezone.zone,'+00:00');
  await pool.execute('DELETE FROM login_attempts WHERE attempt_key IN (?,?)',[hashToken('ip:127.0.0.1'),hashToken('ip:::ffff:127.0.0.1')]);
  const email = `test-${crypto.randomUUID()}@example.test`,password = crypto.randomBytes(24).toString('hex');
  const slug = `test-${crypto.randomUUID()}`;
  const caseStudy = { role: 'Application developer',challenge: 'A verified user problem',solution: 'A practical implementation',outcomes: 'A verified result' };
  const [admin] = await pool.execute('INSERT INTO administrators (email,password_hash) VALUES (?,?)',[email,await bcrypt.hash(password,12)]);
  const app = createApp({ pool,config });
  const agent = request.agent(app);const origin = config.origins[0];let csrf;let item;let firstRevision;let mediaId;
  const mutate = (method,url,body) => agent[method](`/api/v1${url}`).set('Origin',origin).set('X-CSRF-Token',csrf).send(body);
  try {
    await t.test('health and anonymous visibility',async () => { assert.equal((await request(app).get('/api/v1/health')).status,200);assert.equal((await request(app).get('/api/v1/admin/preview')).status,401); });
    await t.test('failed and successful login with persistent session and CSRF',async () => {
      assert.equal((await agent.post('/api/v1/auth/login').set('Origin',origin).send({ email,password: 'incorrect' })).status,401);
      const r = await agent.post('/api/v1/auth/login').set('Origin',origin).send({ email,password });assert.equal(r.status,200);csrf = r.body.data.csrf;
      assert.match(r.headers['set-cookie'][0],/HttpOnly/);assert.match(r.headers['set-cookie'][0],/SameSite=Lax/);
      assert.equal((await agent.get('/api/v1/admin/me')).status,200);
      const otherProcess = createApp({ pool,config });const cookie = r.headers['set-cookie'][0].split(';')[0];assert.equal((await request(otherProcess).get('/api/v1/admin/me').set('Cookie',cookie)).status,200);
    });
    await t.test('create a real draft and reject invalid inputs',async () => {
      assert.equal((await mutate('post','/admin/projects',{ title: '',slug: 'invalid' })).status,422);
      const r = await mutate('post','/admin/projects',{ slug,title: 'Original project',technologies: ['Dart','Node.js'],...caseStudy });assert.equal(r.status,201,JSON.stringify(r.body));item = r.body.data;assert.equal(item.status,'draft');assert.equal(item.challenge,caseStudy.challenge);
      assert.equal((await request(app).get(`/api/v1/projects/${slug}`)).status,404);
      const preview = await agent.get('/api/v1/admin/preview');assert.ok(preview.body.data.projects.some(p => p.id === item.id));
      const revs = await agent.get(`/api/v1/admin/projects/${item.id}/revisions`);firstRevision = revs.body.data[0].id;
    });
    await t.test('upload contents are validated and draft files stay private',async () => {
      const bad = await agent.post('/api/v1/admin/uploads').set('Origin',origin).set('X-CSRF-Token',csrf).attach('file',Buffer.from('<?php echo "bad"; ?>'),'image.png');assert.equal(bad.status,422);
      const png = await sharp({ create: { width: 20,height: 20,channels: 3,background: '#8190ff' } }).png().toBuffer();
      const r = await agent.post('/api/v1/admin/uploads').set('Origin',origin).set('X-CSRF-Token',csrf).attach('file',png,'portrait.png');assert.equal(r.status,201,JSON.stringify(r.body));mediaId = r.body.data.id;
      assert.equal((await request(app).get(`/api/v1/media/${mediaId}`)).status,404);
      assert.equal((await agent.get(`/api/v1/media/${mediaId}`)).status,200);
      const update = await mutate('put',`/admin/projects/${item.id}`,{ slug,title: 'Original project',cover_id: mediaId,...caseStudy,version: item.version });assert.equal(update.status,200,JSON.stringify(update.body));item = update.body.data;
    });
    await t.test('publish exposes only the saved snapshot and referenced files',async () => {
      const r = await mutate('patch',`/admin/projects/${item.id}/publish`,{ version: item.version });assert.equal(r.status,200,JSON.stringify(r.body));item = r.body.data;
      const live = await request(app).get(`/api/v1/projects/${slug}`);assert.equal(live.body.data.title,'Original project');assert.ok(live.body.data.published_at);assert.ok(live.body.data.published_updated_at);assert.equal(live.body.data.outcomes,caseStudy.outcomes);
      const summary = (await request(app).get('/api/v1/portfolio?view=summary')).body.data.projects.find(project => project.id === item.id);
      assert.equal(summary.role,caseStudy.role);assert.equal(Object.hasOwn(summary,'challenge'),false);assert.equal(Object.hasOwn(summary,'description'),false);
      assert.equal((await request(app).get(`/api/v1/projects/${slug.toUpperCase()}`)).status,404);
      const image = await request(app).get(`/api/v1/media/${mediaId}`);assert.equal(image.status,200);assert.equal(image.headers['cache-control'],'private, no-store');
    });
    await t.test('draft edits cannot replace live content or its slug/order',async () => {
      const r = await mutate('put',`/admin/projects/${item.id}`,{ slug: `${slug}-edited`,title: 'Private edited title',display_order: 99,version: item.version });assert.equal(r.status,200,JSON.stringify(r.body));item = r.body.data;assert.equal(item.has_unpublished_changes,true);
      assert.equal((await request(app).get(`/api/v1/projects/${slug}`)).body.data.title,'Original project');assert.equal((await request(app).get(`/api/v1/projects/${slug}-edited`)).status,404);
      assert.equal((await mutate('patch',`/admin/projects/${item.id}/publish`,{ version: item.version-1 })).status,409);
      assert.equal((await mutate('delete',`/admin/media/${mediaId}`)).status,409);
    });
    await t.test('restore creates a draft and preserves published content',async () => {
      const r = await mutate('post',`/admin/projects/${item.id}/restore/${firstRevision}`,{ version: item.version });assert.equal(r.status,200,JSON.stringify(r.body));item = r.body.data;assert.equal(item.title,'Original project');assert.equal(item.cover_id,null);
      assert.equal((await request(app).get(`/api/v1/media/${mediaId}`)).status,200);
    });
    await t.test('search, pagination, missing records and protected revisions',async () => {
      const r = await agent.get('/api/v1/admin/projects?search=Original&status=published&limit=1');assert.equal(r.status,200);assert.equal(r.body.data.items.length,1);
      assert.equal((await agent.get('/api/v1/admin/projects/2147483647')).status,404);
      assert.equal((await request(app).get(`/api/v1/admin/projects/${item.id}/revisions`)).status,401);
      assert.equal((await agent.get('/api/v1/admin/projects?page=-1')).status,422);
    });
    await t.test('unpublishing hides content and its former public media',async () => {
      const r = await mutate('patch',`/admin/projects/${item.id}/unpublish`,{ version: item.version });assert.equal(r.status,200);item = r.body.data;
      assert.equal((await request(app).get(`/api/v1/projects/${slug}`)).status,404);assert.equal((await request(app).get(`/api/v1/media/${mediaId}`)).status,404);
    });
    await t.test('delete removes the record and enables media cleanup',async () => {
      assert.equal((await mutate('delete',`/admin/projects/${item.id}`,{ version: item.version })).status,204);
      assert.equal((await agent.get(`/api/v1/admin/projects/${item.id}`)).status,404);
      assert.equal((await mutate('delete',`/admin/media/${mediaId}`)).status,204);
    });
    await t.test('all other CMS categories save, edit, publish, unpublish and delete',async () => {
      const fixtures = {
        profile: { slug: 'profile',full_name: 'Audit profile',headline: 'Audit headline' },
        settings: { slug: 'settings',site_title: 'Audit site' },
        experience: { slug,organization: 'Audit organization',role: 'Developer',start_date: '2024-01-01',is_current: true },
        skills: { slug,name: 'Audit skill',category: 'Development' },
        services: { slug,title: 'Application development',summary: 'A real editable service offer.' },
        achievements: { slug,title: 'Audit achievement',achievement_date: '2025-01-01' },
        community: { slug,title: 'Audit community',role: 'Mentor' },
        'social-links': { slug,label: 'Audit link',url: 'https://example.test/profile' }
      };
      for (const [kind,body] of Object.entries(fixtures)) {
        // Existing singleton content belongs to the DB owner and is never modified.
        if (['profile','settings'].includes(kind)) {
          const existing = await agent.get(`/api/v1/admin/${kind}`);
          if (existing.body.data.total > 0) continue;
        }
        let r = await mutate('post',`/admin/${kind}`,body);assert.equal(r.status,201,kind);let record = r.body.data;
        if (kind === 'services') assert.ok(!(await request(app).get('/api/v1/services')).body.data.items.some(service => service.id === record.id));
        r = await mutate('put',`/admin/${kind}/${record.id}`,{ ...body,display_order: 17,version: record.version });assert.equal(r.status,200,kind);record = r.body.data;
        r = await mutate('patch',`/admin/${kind}/${record.id}/publish`,{ version: record.version });assert.equal(r.status,200,kind);record = r.body.data;
        const publicData = (await request(app).get('/api/v1/portfolio')).body.data[kind];
        assert.ok(Array.isArray(publicData) ? publicData.some(e => e.id === record.id && e.display_order === 17) : publicData.id === record.id,kind);
        r = await mutate('patch',`/admin/${kind}/${record.id}/unpublish`,{ version: record.version });assert.equal(r.status,200,kind);record = r.body.data;
        const hidden = (await request(app).get('/api/v1/portfolio')).body.data[kind];
        assert.ok(Array.isArray(hidden) ? !hidden.some(e => e.id === record.id) : hidden === null,kind);
        assert.equal((await mutate('delete',`/admin/${kind}/${record.id}`,{ version: record.version })).status,204,kind);
      }
    });
    await t.test('blog drafts, publication snapshots, SEO output, revision restore and unpublishing',async () => {
      const body = { slug,title: 'Published article',body: '## A heading\n\nOriginal article body.',focus_keyword: 'article',seo_title: 'Article search title',seo_description: 'Article description' };
      let r = await mutate('post','/admin/blog',body);assert.equal(r.status,201,JSON.stringify(r.body));let record = r.body.data;
      const original = (await agent.get(`/api/v1/admin/blog/${record.id}/revisions`)).body.data[0].id;
      assert.equal((await request(app).get(`/api/v1/blog/${slug}`)).status,404);
      assert.equal((await request(app).get(`/api/v1/seo/blog/${slug}`)).status,404);
      r = await mutate('patch',`/admin/blog/${record.id}/publish`,{ version: record.version });assert.equal(r.status,200);record = r.body.data;
      const firstPublished = record.published_at;
      assert.equal((await request(app).get(`/api/v1/blog/${slug}`)).body.data.title,'Published article');
      assert.equal((await request(app).get(`/api/v1/blog/${slug.toUpperCase()}`)).status,404);
      let html = await request(app).get(`/api/v1/seo/blog/${slug}`);assert.equal(html.status,200);assert.match(html.text,/<h2>A heading<\/h2>/);
      assert.ok((await request(app).get('/api/v1/seo/sitemap.xml')).text.includes(`/blog/${slug}`));
      r = await mutate('put',`/admin/blog/${record.id}`,{ ...body,title: 'Private edit',noindex: true,version: record.version });assert.equal(r.status,200);record = r.body.data;
      html = await request(app).get(`/api/v1/seo/blog/${slug}`);assert.ok(!html.text.includes('Private edit'));assert.equal(html.headers['x-robots-tag'],'index, follow');
      r = await mutate('patch',`/admin/blog/${record.id}/publish`,{ version: record.version });assert.equal(r.status,200);record = r.body.data;
      assert.equal(record.published_at,firstPublished);assert.ok(record.published_updated_at >= firstPublished);
      assert.equal((await request(app).get(`/api/v1/seo/blog/${slug}`)).headers['x-robots-tag'],'noindex, follow');
      assert.ok(!(await request(app).get('/api/v1/seo/sitemap.xml')).text.includes(`/blog/${slug}`));
      r = await mutate('post',`/admin/blog/${record.id}/restore/${original}`,{ version: record.version });assert.equal(r.status,200);record = r.body.data;assert.equal(record.title,'Published article');
      assert.equal((await request(app).get(`/api/v1/blog/${slug}`)).body.data.title,'Private edit');
      r = await mutate('patch',`/admin/blog/${record.id}/unpublish`,{ version: record.version });assert.equal(r.status,200);record = r.body.data;
      assert.equal(record.published_at,firstPublished);
      assert.equal((await request(app).get(`/api/v1/blog/${slug}`)).status,404);
      assert.equal((await request(app).get(`/api/v1/seo/blog/${slug}`)).status,404);
      r = await mutate('patch',`/admin/blog/${record.id}/publish`,{ version: record.version });assert.equal(r.status,200);record = r.body.data;assert.equal(record.published_at,firstPublished);
      assert.equal((await request(app).get(`/api/v1/blog/${slug}`)).body.data.published_at,firstPublished);
      assert.equal((await mutate('delete',`/admin/blog/${record.id}`,{ version: record.version })).status,204);
    });
    await t.test('expired sessions cannot access the admin API',async () => {
      await pool.execute('UPDATE sessions SET expires_at=UTC_TIMESTAMP()-INTERVAL 1 SECOND WHERE admin_id=?',[admin.insertId]);
      assert.equal((await agent.get('/api/v1/admin/me')).status,401);
      const r = await agent.post('/api/v1/auth/login').set('Origin',origin).send({ email,password });assert.equal(r.status,200);csrf = r.body.data.csrf;
    });
    await t.test('password change invalidates every existing session',async () => {
      assert.equal((await mutate('post','/admin/password',{ current_password: 'incorrect',new_password: crypto.randomBytes(24).toString('hex') })).status,422);
      assert.equal((await agent.get('/api/v1/admin/me')).status,200);
      const next = crypto.randomBytes(24).toString('hex');assert.equal((await mutate('post','/admin/password',{ current_password: password,new_password: next })).status,200);
      assert.equal((await agent.get('/api/v1/admin/me')).status,401);
      const r = await agent.post('/api/v1/auth/login').set('Origin',origin).send({ email,password: next });assert.equal(r.status,200);csrf = r.body.data.csrf;
      assert.equal((await mutate('post','/auth/logout')).status,200);assert.equal((await agent.get('/api/v1/admin/me')).status,401);
    });
    await t.test('persistent account throttle rejects excessive attempts',async () => {
      await pool.execute('INSERT INTO login_attempts (attempt_key,attempts) VALUES (?,10) ON DUPLICATE KEY UPDATE attempts=10',[hashToken(`account:${email}`)]);
      assert.equal((await agent.post('/api/v1/auth/login').set('Origin',origin).send({ email,password: 'incorrect' })).status,429);
    });
  } finally {
    // Dedicated test DB retains its audit trail; no production records are touched.
    await pool.execute('DELETE FROM sessions WHERE admin_id=?',[admin.insertId]);
    await pool.end();await fs.rm(config.storage,{ recursive: true,force: true });
  }
});
