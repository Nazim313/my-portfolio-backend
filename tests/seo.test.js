import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { parseConfig } from '../src/config/env.js';
import { renderBody } from '../src/routes/seo.js';
import { parseContent } from '../src/validators/content.js';
const config = parseConfig({ NODE_ENV: 'test',DB_USER: 'unused',DB_NAME: 'unused',SESSION_SECRET: 'test-only-secret-value-repeated-for-configuration-testing',FRONTEND_ORIGINS: 'https://portfolio.example',COOKIE_SECURE: 'false' });
const post = { slug: 'first-post',title: '<script>Bad title</script>',body: '## Useful heading\n\n<script>alert(1)</script>\n\n[Source](https://example.com)\n\n[Broken](https://[invalid)',excerpt: 'A useful article',author: 'Author',seo_title: 'Search title',seo_description: 'Search description',cover_id: 4,cover_alt: 'Cover description',published_at: '2026-10-25T00:00:00Z' };
const portfolio = { settings: { site_title: 'Test portfolio',site_url: 'https://portfolio.example' },projects: [{ slug: 'project' }],blog: [post,{ ...post,slug: 'hidden',noindex: true },{ ...post,slug: 'external-canonical',canonical_url: 'https://other.example/article' }] };
const content = { portfolio: async () => portfolio,post: async slug => {
  const found = portfolio.blog.find(p => p.slug === slug);
  if (!found) { const error = new Error('Article not found');error.status = 404;throw error; }
  return found;
} };
const app = createApp({ config,pool: {},services: { content } });
test('blog schema validates content and keeps SEO defaults backward compatible',() => {
  const record = parseContent('blog',{ slug: 'first-post',title: 'First post',body: 'My writing' });
  assert.equal(record.noindex,false);assert.equal(record.canonical_url,'');assert.equal(record.focus_keyword,'');
  for (const patch of [{ body: '' },{ canonical_url: 'javascript:alert(1)' },{ body: 'x'.repeat(50001) },{ noindex: 'false' }]) assert.throws(() => parseContent('blog',{ ...record,...patch }));
  assert.equal(parseContent('settings',{ slug: 'settings',site_title: 'Site' }).site_url,'');
  for (const site_url of ['https://example.com/path','https://example.com?x=1','https://name:secret@example.com']) assert.throws(() => parseContent('settings',{ slug: 'settings',site_title: 'Site',site_url }));
});
test('HTML article contains crawlable content, escaped output, canonical, social tags and valid schema',async () => {
  const r = await request(app).get('/api/v1/seo/blog/first-post');assert.equal(r.status,200);
  assert.match(r.headers['content-type'],/text\/html/);assert.match(r.text,/<h2>Useful heading<\/h2>/);
  assert.ok(!r.text.includes('<script>alert(1)</script>'));assert.ok(r.text.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(r.text.includes('rel="canonical" href="https://portfolio.example/blog/first-post"'));
  assert.ok(r.text.includes('property="og:image"'));assert.match(r.headers['content-security-policy'],/style-src 'sha256-/);
  const schema = JSON.parse(r.text.match(/type="application\/ld\+json">(.*?)<\/script>/s)[1]);
  assert.equal(schema['@type'],'BlogPosting');assert.equal(schema.headline,post.title);assert.equal(schema.author.name,'Author');
  assert.equal((await request(app).get('/api/v1/seo/blog/draft')).status,404);
});
test('sitemap excludes hidden and externally canonical articles, and robots excludes private routes',async () => {
  const r = await request(app).get('/api/v1/seo/sitemap.xml');assert.equal(r.status,200);
  assert.ok(r.text.includes('/blog/first-post'));assert.ok(r.text.includes('/projects/project'));
  assert.ok(!r.text.includes('/blog/hidden'));assert.ok(!r.text.includes('/blog/external-canonical'));
  const hidden = await request(app).get('/api/v1/seo/blog/hidden');assert.equal(hidden.headers['x-robots-tag'],'noindex, follow');
  const robots = await request(app).get('/api/v1/seo/robots.txt');assert.match(robots.text,/Disallow: \/admin/);assert.match(robots.text,/Sitemap: https:\/\/portfolio.example\/sitemap.xml/);
});
test('blog index uses bounded pagination and safe output',async () => {
  assert.equal((await request(app).get('/api/v1/seo/blog?page=-1')).status,422);
  const r = await request(app).get('/api/v1/seo/blog');assert.equal(r.status,200);assert.ok(r.text.includes('href="/blog/first-post"'));assert.ok(!r.text.includes('<script>Bad title</script>'));
});
test('writing format escapes scripts and rejects unsafe and malformed links',() => {
  assert.ok(!renderBody('[bad](javascript:alert(1))').includes('<a'));
  assert.ok(!renderBody('[bad](https://[invalid)').includes('<a'));
  assert.match(renderBody('[Related](/blog/related)'),/href="\/blog\/related"/);
  assert.match(renderBody('- first\n- second'),/<li>first<\/li>/);
});
