// Fixture-only browser review: actual renderer, routing, CSP and browser scripts;
// no database connection, production requests, publishing or owner content writes.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import sharp from 'sharp';
import { createPreviewApp } from '../../scripts/preview.js';
import { parseConfig } from '../../src/config/env.js';

const workspace = await fs.mkdtemp(path.join(os.tmpdir(),'nazim-public-review-'));
const shots = process.env.BROWSER_ARTIFACT_DIR || path.join(workspace,'screenshots');
await fs.mkdir(shots,{ recursive: true });
const originalWeb = fileURLToPath(new URL('../../../Frontend/web/',import.meta.url));
await fs.writeFile(path.join(workspace,'studio.html'),(await fs.readFile(path.join(originalWeb,'index.html'),'utf8')).replace('$FLUTTER_BASE_HREF','/'));
await fs.copyFile(path.join(originalWeb,'favicon.svg'),path.join(workspace,'favicon.svg'));
const photoPath = path.join(workspace,'fixture.webp');
await sharp({ create: { width: 400,height: 500,channels: 3,background: '#8190ff' } }).webp().toFile(photoPath);
const resumePath = path.join(workspace,'fixture.pdf');
await fs.writeFile(resumePath,'%PDF-1.4\nFixture-only Resume\n%%EOF\n');
const profile = { full_name: 'NAZIM UL HASAN',headline: 'App Development & Digital Growth',introduction: 'I connect application development, digital marketing, and business development to turn useful ideas into practical work. My experience in community learning and mentoring shapes how I collaborate with teams, support people, and explore opportunities for growth.',biography: 'I enjoy building useful things.\n\nCommunity learning shapes how I work.\n\nMy longer story belongs here.',photo_id: 1,resume_id: 2,email: 'nazim@example.test',location: 'Khulna, Bangladesh',availability: 'Open to opportunities & collaboration' };
const project = { slug: 'fixture-project',title: 'A clearly labelled fixture project',summary: 'Browser verification content, never published to a real portfolio.',description: 'This project exists only in this local fixture.',role: 'Developer',challenge: 'Make public content useful immediately.',solution: 'Render complete HTML.',outcomes: 'A testable public experience.',lifecycle: 'concept',technologies: ['Flutter','Node.js'],cover_id: 1,gallery: [1],published_at: '2026-10-01T00:00:00Z',published_updated_at: '2026-10-27T00:00:00Z' };
const article = { slug: 'fixture-article',title: 'A fixture article',excerpt: 'A test article for public navigation.',body: '## Useful public content\n\nThis is only a local browser fixture.',author: 'Nazim Ul Hasan',reading_minutes: 1,published_at: '2026-10-01T00:00:00Z',published_updated_at: '2026-10-27T00:00:00Z' };
const portfolio = { profile,settings: { site_title: 'Nazim Ul Hasan',footer_note: 'An editable footer note.' },projects: [project],services: [{ title: 'App development',summary: 'Practical applications for useful ideas.' },{ title: 'Digital marketing & growth',summary: 'Connect work with its audience.' },{ title: 'Business development',summary: 'Explore opportunities and relationships.' }],experience: [{ role: 'Mentor',organization: 'bdapps',description: 'Support community learning.',start_date: '2024-01-01',is_current: true }],skills: [{ name: 'Flutter',category: 'Development' }],achievements: [{ title: 'A fixture recognition',description: 'Local review content.' }],community: [],blog: [article],'social-links': [{ label: 'LinkedIn',url: 'https://www.linkedin.com/in/fixture-only' }] };
const fail = () => { const error = new Error('Not found');error.status = 404;throw error; };
const config = parseConfig({ NODE_ENV: 'test',DB_NAME: 'unused',DB_USER: 'unused',SESSION_SECRET: 'fixture-only-secret-repeated-until-long-enough-for-validation',FRONTEND_ORIGINS: 'http://127.0.0.1',COOKIE_SECURE: 'false' });
const app = createPreviewApp({ pool: {},config,webRoot: workspace,services: {
  content: { portfolioSummary: async () => portfolio,portfolio: async () => portfolio,project: async slug => slug === project.slug ? project : fail(),post: async slug => slug === article.slug ? article : fail() },
  auth: { session: async () => null },
  media: { get: async id => id === 1 ? { path: photoPath,mime_type: 'image/webp' } : id === 2 ? { path: resumePath,mime_type: 'application/pdf' } : fail() }
} });
const server = app.listen(0,'127.0.0.1');
await new Promise(resolve => server.once('listening',resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
config.publicSiteUrl = origin;config.origins = [origin];
let browser;
const errors = [];
const publicRequests = [];
async function checkWidth(page,label) {
  const layout = await page.evaluate(() => ({
    fits: globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth,
    overflow: [...globalThis.document.querySelectorAll('body *')].map(element => ({ tag: element.tagName,class: element.className,right: element.getBoundingClientRect().right })).filter(element => element.right > globalThis.innerWidth+1).slice(0,8)
  }));
  assert.ok(layout.fits,`${label}: horizontal overflow ${JSON.stringify(layout.overflow)}`);
}
try {
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless: true });
  const context = await browser.newContext({ viewport: { width: 390,height: 844 },colorScheme: 'dark' });
  const page = await context.newPage();
  page.on('pageerror',error => errors.push(error.message));
  page.on('request',req => publicRequests.push(req.url()));
  await page.goto(origin,{ waitUntil: 'networkidle' });
  const contact = page.locator('.hero-actions').getByRole('link',{ name: 'Work with me',exact: true });
  const resume = page.locator('.hero-actions').getByRole('link',{ name: 'Resume',exact: true });
  for (const control of [contact,resume]) { const bounds = await control.boundingBox();assert.ok(bounds && bounds.y+bounds.height < 844,'Hero contact and Resume must fit in the first mobile viewport'); }
  const download = page.waitForEvent('download');await resume.click();assert.equal((await download).suggestedFilename(),'resume.pdf');
  await page.locator('.mobile-menu summary').focus();await page.keyboard.press('Enter');assert.equal(await page.locator('.mobile-menu').getAttribute('open'),'');
  await page.keyboard.press('Escape');assert.equal(await page.locator('.mobile-menu').getAttribute('open'),null);
  await page.locator('.mobile-menu summary').click();await page.locator('.mobile-menu').getByRole('link',{ name: 'Work',exact: true }).click();
  assert.equal(new URL(page.url()).hash,'#work');assert.equal(await page.locator('.mobile-menu').getAttribute('open'),null);
  await page.getByRole('link',{ name: 'Explore project →',exact: true }).click();await page.getByRole('heading',{ name: project.title,exact: true }).waitFor();
  await page.goBack();assert.equal(new URL(page.url()).hash,'#work');
  await page.goto(`${origin}/blog`);await page.getByRole('link',{ name: 'Read article →',exact: true }).click();await page.getByRole('heading',{ name: 'Useful public content',exact: true }).waitFor();
  assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'),`${origin}/blog/fixture-article`);
  assert.equal((await page.request.get(`${origin}/projects/missing`)).status(),404);
  assert.equal((await page.request.get(`${origin}/unrecognised`)).status(),404);
  await page.goto(origin);await page.getByRole('button',{ name: 'Switch to light mode',exact: true }).click();await page.reload();
  assert.equal(await page.locator('html').getAttribute('data-theme'),'light');
  await page.evaluate(() => Object.defineProperty(globalThis.navigator,'clipboard',{ value: { writeText: async () => { throw new Error('Fixture denies clipboard'); } },configurable: true }));
  await page.getByRole('button',{ name: 'Copy email',exact: true }).click();await page.getByRole('status').filter({ hasText: 'Copy unavailable.' }).waitFor();
  assert.equal(await page.locator('#contact').getByRole('link',{ name: profile.email,exact: true }).getAttribute('href'),'mailto:nazim%40example.test');
  for (const theme of ['dark','light']) {
    await page.evaluate(theme => { globalThis.localStorage.setItem('portfolio-theme',theme); },theme);
    for (const width of [320,390,768,1440,1920]) {
      await page.setViewportSize({ width,height: 1000 });await page.goto(origin,{ waitUntil: 'networkidle' });
      assert.equal(await page.locator('html').getAttribute('data-theme'),theme);
      await checkWidth(page,`${theme}-${width}`);
      await page.screenshot({ path: path.join(shots,`${theme}-${width}-home.png`),fullPage: true });
      await page.evaluate(() => {
        const elements = [...globalThis.document.querySelectorAll('h1,h2,h3,p,a,button,summary,li')];
        const sizes = elements.map(element => parseFloat(globalThis.getComputedStyle(element).fontSize));
        elements.forEach((element,index) => { element.style.fontSize=`${sizes[index]*2}px`; });
      });
      await checkWidth(page,`${theme}-${width}-200percent-text`);
    }
  }
  assert.ok(!publicRequests.some(url => /flutter_bootstrap|main\.dart\.js|canvaskit/.test(url)),'Public pages must not download Flutter');
  const noJs = await browser.newContext({ javaScriptEnabled: false,viewport: { width: 390,height: 844 } });
  const native = await noJs.newPage();await native.goto(origin);
  await native.getByRole('heading',{ name: 'Nazim Ul Hasan',exact: true }).waitFor();
  assert.equal(await native.getByRole('button',{ name: /Switch/ }).count(),0);
  assert.equal(await native.getByRole('button',{ name: 'Copy email',exact: true }).count(),0);
  await native.locator('.mobile-menu summary').click();await native.locator('.mobile-menu').getByRole('link',{ name: 'Work',exact: true }).click();
  assert.equal(new URL(native.url()).hash,'#work');
  await native.getByRole('link',{ name: 'Explore project →',exact: true }).click();await native.getByRole('heading',{ name: project.title,exact: true }).waitFor();
  await native.goto(`${origin}/blog/fixture-article`);await native.getByRole('heading',{ name: 'Useful public content',exact: true }).waitFor();
  await native.screenshot({ path: path.join(shots,'no-javascript-article.png'),fullPage: true });await noJs.close();
  const slowContext = await browser.newContext({ viewport: { width: 390,height: 844 } });
  const slow = await slowContext.newPage();const cdp = await slowContext.newCDPSession(slow);
  await cdp.send('Network.enable');await cdp.send('Network.emulateNetworkConditions',{ offline: false,latency: 150,downloadThroughput: 200000,uploadThroughput: 93750 });await cdp.send('Emulation.setCPUThrottlingRate',{ rate: 4 });
  await slow.goto(origin,{ waitUntil: 'domcontentloaded' });await slow.getByRole('heading',{ name: 'Nazim Ul Hasan',exact: true }).waitFor();
  const measurement = await slow.evaluate(() => ({ usefulContentMs: Math.round(globalThis.performance.now()),transferBytes: globalThis.performance.getEntriesByType('navigation').reduce((n,r) => n+r.transferSize,0)+globalThis.performance.getEntriesByType('resource').reduce((n,r) => n+r.transferSize,0) }));
  assert.ok(measurement.usefulContentMs < 3000,`Fixture cold mobile useful content ${measurement.usefulContentMs}ms exceeds 3000ms`);
  console.log('Fixture-only local cold mobile measurement (1.6 Mbps, 150 ms latency, 4× CPU; not production):',JSON.stringify(measurement));await slowContext.close();
  const failureContext = await browser.newContext();const failure = await failureContext.newPage();
  let attempts = 0;await failure.route('**/flutter_bootstrap.js',route => { attempts++;return route.abort(); });
  await failure.goto(`${origin}/admin`);await failure.getByRole('heading',{ name: 'Studio could not finish loading',exact: true }).waitFor();
  await failure.getByRole('button',{ name: 'Retry',exact: true }).click();await failure.getByRole('heading',{ name: 'Studio could not finish loading',exact: true }).waitFor();assert.ok(attempts >= 2,'Studio Retry reloads bootstrap');
  const timeout = await failureContext.newPage();await timeout.clock.install();await timeout.route('**/flutter_bootstrap.js',route => route.fulfill({ contentType: 'text/javascript',body: '// Deliberately does not start Flutter.' }));
  await timeout.goto(`${origin}/admin`);await timeout.getByRole('heading',{ name: 'Loading Studio…',exact: true }).waitFor();await timeout.clock.fastForward(31000);await timeout.getByRole('button',{ name: 'Retry',exact: true }).waitFor();await timeout.screenshot({ path: path.join(shots,'studio-timeout.png') });await failureContext.close();
  assert.deepEqual(errors,[],'No public browser JavaScript/CSP errors');
  console.log('PASS: public HTML routing; JavaScript-disabled navigation; mobile first-screen actions and PDF; layouts/themes/text enlargement; fragments/back navigation; copy fallback; metadata/404s; no Flutter download; Studio startup failure/timeout/Retry.');
  console.log(`Temporary browser artifacts: ${shots}`);
} finally {
  await browser?.close();await new Promise(resolve => server.close(resolve));
}
