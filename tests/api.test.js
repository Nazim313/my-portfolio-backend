import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { parseConfig } from '../src/config/env.js';
const config = parseConfig({ NODE_ENV: 'test',DB_USER: 'unused',DB_NAME: 'unused',SESSION_SECRET: 'test-only-secret-value-repeated-for-configuration-testing',FRONTEND_ORIGINS: 'http://localhost:8080',COOKIE_SECURE: 'false' });
const auth = { session: async token => token === 'valid' ? { id: 1,email: 'unit@example.test' } : null,csrf: () => 'csrf-value',login: async () => { const e = new Error('Email or password is incorrect');e.status = 401;throw e; } };
const pool = { query: async () => [[{ 1: 1 }]] };
const app = createApp({ pool,config,services: { auth } });
test('health probes the database',async () => { const r = await request(app).get('/api/v1/health');assert.equal(r.status,200);assert.equal(r.body.data.status,'ok');assert.ok(r.headers['content-security-policy']); });
test('database errors return a safe response',async () => { const broken = createApp({ config,pool: { query: async () => { throw new Error('secret-password database-host'); } } });const r = await request(broken).get('/api/v1/health');assert.equal(r.status,503);assert.ok(!JSON.stringify(r.body).includes('secret-password')); });
test('protected CRUD, preview and uploads reject anonymous requests',async () => {
  for (const [method,url] of [['get','/admin/services'],['post','/admin/services'],['patch','/admin/services/1/publish'],['get','/admin/blog'],['post','/admin/blog'],['get','/admin/blog/1'],['patch','/admin/blog/1/publish'],['get','/admin/projects'],['get','/admin/preview'],['post','/admin/projects'],['put','/admin/projects/1'],['delete','/admin/projects/1'],['post','/admin/uploads'],['patch','/admin/projects/1/publish'],['get','/admin/media']]) {
    const r = await request(app)[method](`/api/v1${url}`);assert.equal(r.status,401,url);
  }
});
test('login rejects untrusted origins and invalid fields',async () => {
  assert.equal((await request(app).post('/api/v1/auth/login').set('Origin','https://evil.test').send({ email: 'u@example.test',password: 'bad' })).status,403);
  assert.equal((await request(app).post('/api/v1/auth/login').set('Origin','http://localhost:8080').send({ email: 'invalid',password: '' })).status,422);
  assert.equal((await request(app).post('/api/v1/auth/login').set('Origin','http://localhost:8080').send({ email: 'u@example.test',password: 'bad' })).status,401);
});
test('authenticated mutations require origin and CSRF token',async () => {
  const req = () => request(app).post('/api/v1/admin/projects').set('Cookie','portfolio_session=valid');
  assert.equal((await req().set('Origin','http://localhost:8080').send({})).status,403);
  assert.equal((await req().set('Origin','https://evil.test').set('X-CSRF-Token','csrf-value').send({})).status,403);
});
test('CORS allows only configured origins',async () => {
  const good = await request(app).get('/api/v1/health').set('Origin','http://localhost:8080');assert.equal(good.headers['access-control-allow-origin'],'http://localhost:8080');
  const bad = await request(app).get('/api/v1/health').set('Origin','https://evil.test');assert.equal(bad.headers['access-control-allow-origin'],undefined);
});
test('unknown endpoints and malformed JSON have consistent errors',async () => {
  assert.equal((await request(app).get('/api/v1/missing')).status,404);
  const r = await request(app).post('/api/v1/auth/login').set('Content-Type','application/json').send('{');assert.equal(r.status,400);assert.equal(r.body.error.message,'Invalid JSON');
});
test('missing content request bodies are validation errors, not service failures',async () => {
  for (const method of ['post','put']) {
    const r = await request(app)[method](`/api/v1/admin/projects${method === 'put' ? '/1' : ''}`)
      .set('Cookie','portfolio_session=valid').set('Origin','http://localhost:8080').set('X-CSRF-Token','csrf-value');
    assert.equal(r.status,422);
  }
});
test('login rejects passwords exceeding bcrypt UTF-8 byte limit',async () => {
  const r = await request(app).post('/api/v1/auth/login').set('Origin','http://localhost:8080')
    .send({ email: 'u@example.test',password: 'é'.repeat(40) });
  assert.equal(r.status,422);
});
test('portfolio summary is opt-in, validated and never cached',async () => {
  const calls = [];
  const publicApp = createApp({ config,pool,services: { content: {
    portfolio: async () => { calls.push('full');return { projects: [{ description: 'Full case study' }] }; },
    portfolioSummary: async () => { calls.push('summary');return { projects: [{ summary: 'Card summary' }] }; }
  } } });
  const full = await request(publicApp).get('/api/v1/portfolio');
  assert.equal(full.status,200);assert.equal(full.body.data.projects[0].description,'Full case study');
  const summary = await request(publicApp).get('/api/v1/portfolio?view=summary');
  assert.equal(summary.status,200);assert.equal(summary.body.data.projects[0].summary,'Card summary');
  assert.equal(summary.headers['cache-control'],'no-store');
  assert.equal((await request(publicApp).get('/api/v1/portfolio?view=drafts')).status,422);
  assert.deepEqual(calls,['full','summary']);
});
