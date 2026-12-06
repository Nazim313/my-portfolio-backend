import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { parseConfig } from '../src/config/env.js';

const config = parseConfig({ NODE_ENV: 'test',DB_USER: 'unused',DB_NAME: 'unused',SESSION_SECRET: 'test-only-secret-value-repeated-for-configuration-testing',FRONTEND_ORIGINS: 'https://portfolio.example',COOKIE_SECURE: 'false' });
const published = {
  profile: { full_name: 'NAZIM UL HASAN',headline: 'App Development & Digital Growth',introduction: 'I help people turn useful ideas into applications and connect their work with the right audience.',biography: 'Technology connects my work.\n\nPeople give it purpose.\n\nThere is more to the story.',email: 'nazim@example.com',photo_id: 1,resume_id: 2,location: 'Khulna, Bangladesh',availability: 'Open to opportunities',seo_title: 'Nazim — Portfolio',published_at: '2026-10-01 00:00:00.000',published_updated_at: '2026-10-27 00:00:00.000' },
  settings: { site_title: 'Nazim Ul Hasan',site_url: 'https://old.example',footer_note: '  Built with care & curiosity.\nThanks <everyone>.  ' },
  projects: [{ slug: 'real-work',title: 'Real work',summary: 'An application concept.',role: 'Designer and developer',lifecycle: 'concept',cover_id: 3,technologies: ['Flutter'] }],
  services: [{ title: 'App development',summary: 'Practical applications for real needs.' },{ title: 'Digital marketing & growth',summary: 'Connect useful work with its audience.' },{ title: 'Business development',summary: 'Explore opportunities and relationships.' }],
  experience: [{ role: 'Mentor',organization: 'bdapps',start_date: '2024-01-01',is_current: true,description: 'Support community learning.' }],
  skills: [{ name: 'Flutter',category: 'Development' }],
  achievements: [{ title: 'Community recognition',organization: 'bdapps',achievement_date: '2023-12-31' }],
  community: [{ title: 'Learning together',organization: 'bdapps',description: 'A community workshop.' }],
  blog: [{ slug: 'useful-ideas',title: 'Useful ideas',excerpt: 'A lesson from practice.',reading_minutes: 2,published_at: '2026-10-01T00:00:00.000Z',published_updated_at: '2026-10-27T00:00:00.000Z' }],
  'social-links': [{ label: 'LinkedIn',url: 'https://www.linkedin.com/in/nazim' }]
};
function fixture(data = published,overrides = {}) {
  const calls = { summary: 0,full: 0 };
  const missing = () => { const error = new Error('Private draft details');error.status = 404;throw error; };
  const services = {
    portfolioSummary: async () => { calls.summary++;return data; },
    portfolio: async () => { calls.full++;return data; },
    project: async slug => {
      const project = (data.projects ?? []).find(p => p.slug === slug);
      return project ? { ...project,description: 'Legacy project description.',challenge: 'A clear challenge.',solution: 'A thoughtful approach.',outcomes: 'A useful learning outcome.',repository_url: 'javascript:alert(1)',gallery: [4],published_at: '2026-10-01T00:00:00.000Z',published_updated_at: '2026-10-27T00:00:00.000Z' } : missing();
    },
    post: async slug => {
      const post = (data.blog ?? []).find(p => p.slug === slug);
      return post ? { ...post,body: '## A useful lesson\n\nAn honest explanation.' } : missing();
    },
    ...overrides
  };
  return { app: createApp({ pool: {},config: { ...config,publicSiteUrl: 'https://portfolio.example' },services: { content: services } }),calls };
}
const footer = text => text.match(/<footer\b[\s\S]*?<\/footer>/)[0];
const main = text => text.match(/<main\b[\s\S]*?<\/main>/)[0];

test('homepage is immediately readable HTML using only published summaries and ordered sections',async () => {
  const { app,calls } = fixture();
  const r = await request(app).get('/api/v1/seo/portfolio');
  assert.equal(r.status,200);assert.match(r.headers['content-type'],/text\/html/);
  assert.deepEqual(calls,{ summary: 1,full: 0 });
  assert.match(r.text,/<h1[^>]*>Nazim Ul Hasan<\/h1>/);
  assert.match(r.text,/<a href="mailto:nazim%40example.com"[^>]*>Work with me<\/a>/);
  assert.match(r.text,/<a href="\/api\/v1\/media\/2"[^>]*>Resume<\/a>/);
  assert.match(r.text,/alt="Portrait of Nazim Ul Hasan"/);
  assert.match(r.text,/<details class="mobile-menu"><summary>Menu<\/summary>/);
  assert.match(r.text,/<details class="about-more"><summary>More about me<\/summary>/);
  assert.match(r.text,/<a class="skip-link" href="#main-content">Skip to content<\/a>/);
  const positions = ['work','services','experience','about','expertise','recognition','community','articles','contact'].map(id => main(r.text).indexOf(`id="${id}"`));
  assert.ok(positions.every(p => p >= 0));assert.deepEqual(positions,[...positions].sort((a,b) => a-b));
  assert.doesNotMatch(r.text,/flutter_bootstrap|main\.dart\.js|canvaskit|Loading the next chapter/);
  assert.equal(r.headers['cache-control'],'no-store, no-transform');
});

test('shared footer preserves editable text, normal name casing and exact Resume labels',async () => {
  const { app } = fixture();
  const pages = await Promise.all(['/portfolio','/projects/real-work','/blog','/blog/useful-ideas'].map(path => request(app).get(`/api/v1/seo${path}`)));
  const footers = pages.map(r => footer(r.text));
  assert.ok(footers.every(f => f === footers[0]));
  assert.ok(footers[0].includes('  Built with care &amp; curiosity.\nThanks &lt;everyone&gt;.  '));
  assert.match(footers[0],new RegExp(`© ${new Date().getUTCFullYear()} Nazim Ul Hasan`));
  assert.match(footers[0],/>Contact<\/a>/);assert.match(footers[0],/>Resume<\/a>/);assert.match(footers[0],/>LinkedIn<\/a>/);
  assert.doesNotMatch(footers[0],/Studio|\/admin|résumé|Résumé|View Resume|Download Resume/);
});

test('public HTML preserves no-JavaScript email links through hosting transformations',async () => {
  const { app } = fixture();
  for (const path of ['/portfolio','/projects/real-work','/blog','/blog/useful-ideas']) {
    const r = await request(app).get(`/api/v1/seo${path}`);
    assert.match(r.headers['cache-control'],/\bno-transform\b/);
    const opening = r.text.indexOf('<!--email_off-->');
    const closing = r.text.indexOf('<!--/email_off-->');
    assert.ok(opening > r.text.indexOf('<body>') && closing > r.text.indexOf('</footer>'));
    for (const match of r.text.matchAll(/href="mailto:[^"]+"/g)) assert.ok(match.index > opening && match.index < closing);
    assert.match(r.headers['content-security-policy'],/script-src 'nonce-/);
    assert.doesNotMatch(r.text,/email-decode\.min\.js|\/cdn-cgi\/l\/email-protection/);
  }
});

test('legacy single-paragraph biographies become a short overview and expandable remainder without losing text',async () => {
  const sentences = Array.from({ length: 12 },(_,index) => `Milestone ${index+1} brought another opportunity to learn with people and contribute useful ideas to the community.`);
  const biography = sentences.join(' ');
  const { app } = fixture({ ...published,profile: { ...published.profile,biography } });
  const r = await request(app).get('/api/v1/seo/portfolio');
  const about = r.text.match(/<div class="about-text">([\s\S]*?)<\/div>/)[1];
  assert.match(about,/<details class="about-more"><summary>More about me<\/summary>/);
  const overview = about.split('<details')[0];
  assert.equal([...overview.matchAll(/<p>/g)].length,2);
  assert.ok(!overview.includes(sentences.at(-1)));
  assert.equal([...about.matchAll(/<p>(.*?)<\/p>/gs)].map(match => match[1]).join(' '),biography);
  assert.ok(about.includes(sentences.at(-1)));
});

test('mobile menu reaches every visible section while desktop navigation stays compact',async () => {
  const { app } = fixture();
  const r = await request(app).get('/api/v1/seo/portfolio');
  const mobile = r.text.match(/<nav aria-label="Mobile navigation">(.*?)<\/nav>/s)[1];
  const desktop = r.text.match(/<nav class="desktop-nav"[^>]*>(.*?)<\/nav>/s)[1];
  for (const id of ['work','services','experience','about','expertise','recognition','community','articles','contact']) assert.ok(mobile.includes(`href="#${id}"`));
  assert.equal([...desktop.matchAll(/<a /g)].length,5);
  assert.doesNotMatch(desktop,/href="#(?:expertise|recognition|community|articles)"/);
  const sparse = await request(fixture({ profile: { full_name: 'Nazim Ul Hasan' },projects: [],services: [],skills: [],achievements: [],community: [],blog: [] }).app).get('/api/v1/seo/portfolio');
  const sparseMenu = sparse.text.match(/<nav aria-label="Mobile navigation">(.*?)<\/nav>/s)[1];
  assert.equal(sparseMenu,'<a href="#contact">Contact</a>');
});

test('empty collections and unset contact fields produce no dead sections or document links',async () => {
  const { app } = fixture({ profile: { full_name: 'Nazim Ul Hasan',headline: 'App Development & Digital Growth' },settings: { footer_note: '  ' },projects: [],services: [],blog: [],'social-links': [] });
  const r = await request(app).get('/api/v1/seo/portfolio');
  assert.equal(r.status,200);
  assert.doesNotMatch(main(r.text),/id="(?:work|services|experience|about|expertise|recognition|community|articles)"/);
  assert.doesNotMatch(r.text,/>View work<\/a>|>Resume<\/a>|>LinkedIn<\/a>|mailto:/);
  assert.doesNotMatch(footer(r.text),/class="footer-note"/);
  assert.match(main(r.text),/Contact details will be available here soon/);
});

test('external Resume URL remains a viewable link and uploaded PDF takes precedence',async () => {
  const { app } = fixture({ ...published,profile: { ...published.profile,resume_id: null,resume_url: 'https://documents.example/resume.pdf' } });
  const r = await request(app).get('/api/v1/seo/portfolio');
  assert.match(r.text,/<a href="https:\/\/documents.example\/resume.pdf"[^>]*target="_blank">Resume<\/a>/);
  assert.doesNotMatch(r.text,/href="\/api\/v1\/media\/2"/);
  const uploaded = await request(fixture({ ...published,profile: { ...published.profile,resume_url: 'https://documents.example/resume.pdf' } }).app).get('/api/v1/seo/portfolio');
  assert.match(uploaded.text,/<a href="\/api\/v1\/media\/2"[^>]*>Resume<\/a>/);
});

test('published homepage work and services are capped at three with featured work first',async () => {
  const projects = Array.from({ length: 5 },(_,i) => ({ slug: `work-${i}`,title: `Work ${i}`,featured: i === 4 }));
  const services = Array.from({ length: 5 },(_,i) => ({ title: `Offer ${i}`,summary: 'A useful service.' }));
  const r = await request(fixture({ ...published,projects,services }).app).get('/api/v1/seo/portfolio');
  assert.ok(main(r.text).indexOf('Work 4') < main(r.text).indexOf('Work 0'));
  assert.doesNotMatch(main(r.text),/Work 2|Work 3|Offer 3|Offer 4/);
});

test('canonical override corrects homepage, detail, sitemap and robots origins',async () => {
  const { app } = fixture();
  for (const path of ['/portfolio','/projects/real-work','/blog','/blog/useful-ideas']) {
    const r = await request(app).get(`/api/v1/seo${path}`);
    assert.match(r.headers.link,/^<https:\/\/portfolio.example\//);
    assert.match(r.text,/<link rel="canonical" href="https:\/\/portfolio.example\//);
    assert.doesNotMatch(r.text,/https:\/\/old.example/);
  }
  const sitemap = await request(app).get('/api/v1/seo/sitemap.xml');
  assert.match(sitemap.text,/<loc>https:\/\/portfolio.example\/projects\/real-work<\/loc>/);
  assert.match(sitemap.text,/<lastmod>2026-10-27T00:00:00.000Z<\/lastmod>/);
  const robots = await request(app).get('/api/v1/seo/robots.txt');
  assert.match(robots.text,/Sitemap: https:\/\/portfolio.example\/sitemap.xml/);
});

test('project pages render real case-study fields, preserve legacy descriptions and reject unsafe links',async () => {
  const { app } = fixture();
  const r = await request(app).get('/api/v1/seo/projects/real-work');
  assert.equal(r.status,200);assert.match(r.text,/<h1>Real work<\/h1>/);
  for (const heading of ['Overview','My role','The challenge','The approach','The outcome']) assert.ok(r.text.includes(`<h2>${heading}</h2>`));
  assert.match(r.text,/Legacy project description/);assert.match(r.text,/>Concept<\/p>/);
  assert.match(r.text,/alt="Real work — project screenshot 1"/);
  assert.doesNotMatch(r.text,/href="javascript:/);
  const schema = JSON.parse(r.text.match(/type="application\/ld\+json">(.*?)<\/script>/s)[1]);
  assert.equal(schema['@type'],'CreativeWork');assert.equal(schema.datePublished,'2026-10-01T00:00:00.000Z');assert.equal(schema.dateModified,'2026-10-27T00:00:00.000Z');
  const legacy = await request(fixture(published,{ project: async () => ({ slug: 'legacy',title: 'Legacy work',description: 'Existing content.' }) }).app).get('/api/v1/seo/projects/legacy');
  assert.equal(legacy.status,200);assert.match(legacy.text,/Existing content/);assert.doesNotMatch(legacy.text,/<h2>The outcome<\/h2>/);
});

test('missing and unpublished public details return safe HTML 404s and noindex',async () => {
  const { app } = fixture();
  for (const path of ['/projects/draft','/blog/draft','/not-found','/blog?page=999']) {
    const r = await request(app).get(`/api/v1/seo${path}`);
    assert.equal(r.status,404);assert.match(r.headers['content-type'],/text\/html/);
    assert.equal(r.headers['x-robots-tag'],'noindex, follow');assert.match(r.text,/This page could not be found/);
    assert.doesNotMatch(r.text,/Private draft details/);
  }
});

test('public outages return an HTML 503 without exception details or a dead JavaScript-only control',async () => {
  const { app } = fixture(published,{ portfolioSummary: async () => { throw new Error('Database password is secret'); } });
  const r = await request(app).get('/api/v1/seo/portfolio');
  assert.equal(r.status,503);assert.match(r.headers['content-type'],/text\/html/);
  assert.match(r.text,/Temporarily unavailable/);assert.doesNotMatch(r.text,/Database password is secret/);
  assert.match(r.text,/<button[^>]*data-retry hidden>Retry<\/button>/);
  assert.match(r.text,/<a href="\/"[^>]*>Back to portfolio<\/a>/);
  assert.equal(r.headers['cache-control'],'no-store, no-transform');
});

test('published content is escaped in metadata, footer, services and structured data',async () => {
  const dangerous = '</script><script>alert(1)</script>';
  const { app } = fixture({ ...published,profile: { ...published.profile,full_name: dangerous },settings: { ...published.settings,footer_note: dangerous },services: [{ title: dangerous,summary: dangerous }] });
  const r = await request(app).get('/api/v1/seo/portfolio');
  assert.equal(r.status,200);assert.ok(!r.text.includes(dangerous));
  assert.match(r.text,/&lt;\/script&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  const schema = JSON.parse(r.text.match(/type="application\/ld\+json">(.*?)<\/script>/s)[1]);
  assert.equal(schema.mainEntity.name,dangerous);
});
