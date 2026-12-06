import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseConfig } from '../src/config/env.js';
import { createPool } from '../src/db/pool.js';
import { createApp } from '../src/app.js';

// Mirrors the production Vercel routing, with the actual API and local Flutter build.
export function createPreviewApp({ pool,config,services,logger,webRoot = fileURLToPath(new URL('../../Frontend/build/web/',import.meta.url)) }) {
  const app = express();
  app.disable('x-powered-by');
  const api = createApp({ pool,config,services,logger });
  app.use((req,res,next) => req.path.startsWith('/api/') ? api(req,res,next) : next());
  const render = endpoint => (req,res,next) => {
    const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
    req.url = `/api/v1/seo/${typeof endpoint === 'function' ? endpoint(req) : endpoint}${query}`;
    api(req,res,next);
  };
  app.get('/',render('portfolio'));
  app.get('/projects/:slug',render(req => `projects/${encodeURIComponent(req.params.slug)}`));
  app.get('/blog',render('blog'));
  app.get('/blog/:slug',render(req => `blog/${encodeURIComponent(req.params.slug)}`));
  app.get('/sitemap.xml',render('sitemap.xml'));
  app.get('/robots.txt',render('robots.txt'));
  app.get(['/admin','/admin/{*path}','/studio.html'],(_req,res) => {
    res.set('X-Robots-Tag','noindex, nofollow').set('Cache-Control','no-store');
    res.sendFile(path.join(webRoot,'studio.html'),error => {
      if (error && !res.headersSent) res.status(503).type('text').send('Build the studio first, then run: cd Frontend && node scripts/prepare-studio.mjs');
    });
  });
  app.use(express.static(webRoot,{ index: false,redirect: false }));
  app.use(render('not-found'));
  return app;
}

async function main() {
  const port = Number(process.env.PREVIEW_PORT ?? 8080);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PREVIEW_PORT must be a valid port');
  const config = parseConfig(process.env);
  const origin = `http://127.0.0.1:${port}`;
  config.publicSiteUrl = origin;
  config.origins = [origin];
  if (config.NODE_ENV === 'production') throw new Error('Use development or test configuration for the local preview');
  const pool = createPool(config);
  const app = createPreviewApp({ pool,config });
  const server = app.listen(port,'127.0.0.1',() => console.log(`Portfolio preview: ${origin}\nPrivate studio: ${origin}/admin`));
  for (const signal of ['SIGINT','SIGTERM']) process.on(signal,() => server.close(async () => { await pool.end(); process.exit(0); }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(() => {
  console.error('Could not start local preview. Check the local database, configuration, and studio build.');
  process.exitCode = 1;
});
