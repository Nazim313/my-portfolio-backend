import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { configureProxy } from '../../Frontend/scripts/configure-proxy.mjs';
import { prepareStudioOutput } from '../../Frontend/scripts/prepare-studio.mjs';
import { parseConfig } from '../src/config/env.js';
import { createApp } from '../src/app.js';

const env = { NODE_ENV: 'test',DB_USER: 'unused',DB_NAME: 'unused_test',SESSION_SECRET: 'test-only-secret-value-repeated-for-configuration-testing',FRONTEND_ORIGINS: 'https://portfolio.example',COOKIE_SECURE: 'false' };

test('canonical origin override is validated independently of allowed browser origins',() => {
  assert.equal(parseConfig({ ...env,PUBLIC_SITE_URL: 'https://canonical.example/' }).publicSiteUrl,'https://canonical.example');
  assert.equal(parseConfig(env).publicSiteUrl,'');
  for (const PUBLIC_SITE_URL of ['javascript:alert(1)','https://example.com/path','https://name:password@example.com','https://example.com?x=1']) {
    assert.throws(() => parseConfig({ ...env,PUBLIC_SITE_URL }));
  }
  assert.throws(() => parseConfig({ ...env,NODE_ENV: 'production',COOKIE_SECURE: 'true',PUBLIC_SITE_URL: 'http://example.com' }));
});

test('Vercel routes public pages to HTML and reserves Flutter for studio paths',async () => {
  const saved = JSON.parse(await fs.readFile(new URL('../../Frontend/vercel.json',import.meta.url),'utf8'));
  const config = configureProxy(saved,'https://api.example');
  assert.deepEqual(configureProxy(config,'https://api.example'),config,'configuration is idempotent');
  const routes = new Map(config.rewrites.map(rule => [rule.source,rule.destination]));
  assert.equal(routes.get('/'),'https://api.example/api/v1/seo/portfolio');
  assert.equal(routes.get('/projects/:slug'),'https://api.example/api/v1/seo/projects/:slug');
  assert.equal(routes.get('/admin'),'/studio.html');
  assert.equal(routes.get('/admin/:path*'),'/studio.html');
  assert.equal(config.rewrites.at(-1).destination,'https://api.example/api/v1/seo/not-found');
  assert.equal(config.headers.find(rule => rule.source === '/(.*)').headers.some(header => header.key === 'Cache-Control'),false);
  for (const source of ['/','/blog','/projects/:path*','/api/:path*']) {
    assert.ok(config.headers.find(rule => rule.source === source).headers.some(header => header.key === 'Cache-Control' && header.value === 'no-store'));
  }
  for (const origin of ['http://api.example','https://api.example/path','https://user:secret@api.example']) assert.throws(() => configureProxy(saved,origin));
});

test('prepared Studio output cannot shadow the public homepage rewrite',async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(),'portfolio-build-routing-'));
  try {
    const shell = '<!doctype html><title>Private Studio</title>';
    await fs.writeFile(path.join(directory,'index.html'),shell);
    await prepareStudioOutput(directory);
    assert.equal(await fs.readFile(path.join(directory,'studio.html'),'utf8'),shell);
    await assert.rejects(fs.access(path.join(directory,'index.html')),{ code: 'ENOENT' });
    await prepareStudioOutput(directory);
  } finally { await fs.rm(directory,{ recursive: true,force: true }); }
});

test('request diagnostics exclude credentials, request bodies, query strings and exception messages',async () => {
  const records = [];
  const logger = { info: record => records.push(record),error: record => records.push(record) };
  const app = createApp({ config: parseConfig(env),logger,pool: { query: async () => { throw new Error('private database password'); } } });
  const result = await request(app).get('/api/v1/health?token=private-query-token')
    .set('Cookie','portfolio_session=private-session-token').set('Authorization','Bearer private-bearer-token');
  assert.equal(result.status,503);
  const output = JSON.stringify(records);
  for (const privateValue of ['private database password','private-query-token','private-session-token','private-bearer-token']) assert.ok(!output.includes(privateValue));
  assert.ok(records.some(record => record.method === 'GET' && record.status === 503 && Number.isInteger(record.duration_ms)));
  assert.ok(records.some(record => record.code === 'INTERNAL_ERROR' && record.request_id === result.headers['x-request-id']));
  const privateRoute = await request(app).get('/api/v1/admin/me');
  assert.equal(privateRoute.headers['cache-control'],'no-store');
});
