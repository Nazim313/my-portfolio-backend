import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { parseContent,mediaIds } from '../src/validators/content.js';
import { validateUpload } from '../src/services/media.js';
import { parseConfig } from '../src/config/env.js';
test('project defaults are concepts with normalized fields',() => {
  const p = parseContent('projects',{ slug: 'example',title: 'Example' });assert.equal(p.lifecycle,'concept');assert.deepEqual(p.technologies,[]);assert.equal(p.cover_id,null);
  for (const field of ['role','challenge','solution','outcomes']) assert.equal(p[field],'');
});
test('case study fields and service offers enforce their content bounds',() => {
  for (const [field,max] of Object.entries({ role: 160,challenge: 5000,solution: 10000,outcomes: 5000 })) {
    assert.equal(parseContent('projects',{ slug: 'case-study',title: 'Case study',[field]: 'x'.repeat(max) })[field].length,max);
    assert.throws(() => parseContent('projects',{ slug: 'case-study',title: 'Case study',[field]: 'x'.repeat(max+1) }));
  }
  assert.equal(parseContent('services',{ slug: 'development',title: ' Development ',summary: ' Useful software. ' }).summary,'Useful software.');
  for (const patch of [{ title: '' },{ summary: '' },{ title: 'x'.repeat(161) },{ summary: 'x'.repeat(601) },{ price: 99 }]) assert.throws(() => parseContent('services',{ slug: 'development',title: 'Development',summary: 'Useful software.',...patch }));
});
test('invalid URL schemes, slugs, unknown properties and duplicate media are rejected',() => {
  const base = { slug: 'example',title: 'Example' };
  for (const patch of [{ live_url: 'javascript:alert(1)' },{ slug: '../traversal' },{ status: 'published' },{ technologies: ['Dart','Dart'] },{ gallery: [1,1] },{ cover_id: -1 }]) assert.throws(() => parseContent('projects',{ ...base,...patch }));
});
test('date ranges, current roles, singleton slugs and email are validated',() => {
  assert.throws(() => parseContent('experience',{ slug: 'role',organization: 'Org',role: 'Role',start_date: '2024-01-01',end_date: '2023-01-01' }));
  assert.throws(() => parseContent('experience',{ slug: 'role',organization: 'Org',role: 'Role',is_current: true,end_date: '2024-01-01' }));
  assert.throws(() => parseContent('profile',{ slug: 'other',full_name: 'Name',headline: 'Headline' }));
  assert.throws(() => parseContent('profile',{ slug: 'profile',full_name: 'Name',headline: 'Headline',email: 'invalid' }));
});
test('media references exclude internal content identifiers',() => { assert.deepEqual(mediaIds({ id: 77,published_revision_id: 4,cover_id: 2,gallery: [2,3] }),[2,3]); });
test('uploads reject scripts, SVG, corrupt images, oversized and missing files',async () => {
  for (const file of [undefined,Buffer.from('<?php echo 1; ?>'),Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),Buffer.alloc(8*1024*1024+1),Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])]) await assert.rejects(() => validateUpload(file));
});
test('image uploads are decoded and re-encoded to WebP',async () => {
  const png = await sharp({ create: { width: 10,height: 10,channels: 3,background: '#8190ff' } }).png().toBuffer();const clean = await validateUpload(png);assert.equal(clean.mime,'image/webp');assert.equal((await sharp(clean.buffer).metadata()).format,'webp');
});
test('PDF uploads require a trailer',async () => {
  const valid = await validateUpload(Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF'));assert.equal(valid.mime,'application/pdf');await assert.rejects(() => validateUpload(Buffer.from('%PDF-1.4 missing trailer')));
});
test('production configuration rejects insecure cookies and weak secrets',() => {
  assert.throws(() => parseConfig({ DB_USER: 'u',DB_NAME: 'd',SESSION_SECRET: 'short',FRONTEND_ORIGINS: 'https://example.test' }));
  assert.throws(() => parseConfig({ NODE_ENV: 'production',DB_USER: 'u',DB_NAME: 'd',SESSION_SECRET: 'x'.repeat(64),FRONTEND_ORIGINS: 'https://example.test',COOKIE_SECURE: 'false' }));
});
