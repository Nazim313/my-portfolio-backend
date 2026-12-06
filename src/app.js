import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { ZodError } from 'zod';
import { ContentService } from './services/content.js';
import { AuthService } from './services/auth.js';
import { MediaService } from './services/media.js';
import { security } from './middleware/security.js';
import { apiRouter } from './routes/api.js';
import { seoRouter } from './routes/seo.js';
export function createApp({ pool,config,logger,services = {} }) {
  const app = express(); app.disable('x-powered-by'); app.set('trust proxy',config.TRUST_PROXY);
  app.use(helmet());
  app.use((req,res,next) => {
    req.requestId = crypto.randomUUID();
    res.set('X-Request-ID',req.requestId);
    const started = performance.now();
    res.once('finish',() => logger?.info?.({
      request_id: req.requestId,method: req.method,
      route: req.route?.path ? `${req.baseUrl ?? ''}${req.route.path}` : 'unmatched',
      status: res.statusCode,duration_ms: Math.round(performance.now()-started),
      ...(res.locals.errorCode ? { code: /^[A-Z0-9_]{1,80}$/.test(res.locals.errorCode) ? res.locals.errorCode : 'PUBLIC_RENDER_FAILED' } : {})
    },'Request completed'));
    next();
  });
  app.use(cors({ origin(origin,cb) { cb(null,!origin || config.origins.includes(origin)); }, credentials: true,methods: ['GET','POST','PUT','PATCH','DELETE','OPTIONS'],allowedHeaders: ['Content-Type','X-CSRF-Token'] }));
  app.use('/api',(_req,res,next) => { res.set('Cache-Control','no-store'); next(); });
  app.use('/api',rateLimit({ windowMs: 60000,limit: 180,standardHeaders: 'draft-8',legacyHeaders: false,message: { error: { message: 'Too many requests. Please wait a minute.' } } }));
  app.use(express.json({ limit: '512kb' })); app.use(cookieParser());
  const content = services.content ?? new ContentService(pool);
  const auth = services.auth ?? new AuthService(pool,config);
  const media = services.media ?? new MediaService(pool,config);
  app.use('/api/v1/seo',seoRouter({ content,config }));
  app.use('/api/v1',apiRouter({ pool,content,auth,media,guard: security(auth,config) }));
  app.use((_req,res) => res.status(404).json({ error: { message: 'Endpoint not found' } }));
  app.use((err,req,res,_next) => {
    if (res.headersSent) return;
    let status = err.status ?? 500; let message = err.message;
    let details;
    if (err instanceof ZodError) { status = 422; message = 'Please check the submitted fields'; details = err.issues.map(i => ({ field: i.path.join('.'),message: i.message })); }
    else if (err.code === 'ER_DUP_ENTRY') { status = 409; message = 'This slug or record already exists'; }
    else if (err.code === 'ER_ROW_IS_REFERENCED_2' || err.code === 'ER_NO_REFERENCED_ROW_2') { status = 409; message = 'This item is referenced or a linked record no longer exists'; }
    else if (err.code === 'LIMIT_FILE_SIZE') { status = 413; message = 'File must be no larger than 8 MB'; }
    else if (err.name === 'MulterError') { status = 422; message = 'Upload one file using the file field'; }
    else if (err.type === 'entity.parse.failed') { status = 400; message = 'Invalid JSON'; }
    else if (err.type === 'entity.too.large') { status = 413; message = 'Request is too large'; }
    if (status >= 500) {
      logger?.error({ request_id: req.requestId,method: req.method,route: req.route?.path ?? 'unmatched',
        code: /^[A-Z0-9_]{1,80}$/.test(err.code ?? '') ? err.code : 'INTERNAL_ERROR',
        // Keep stack locations for diagnosis without database messages or request data.
        frames: String(err.stack ?? '').split('\n').slice(1,8).filter(line => /^\s+at /.test(line))
      },'Request failed');
      message = 'Service temporarily unavailable. Please try again.'; status = 503;
    }
    res.set('Cache-Control','no-store').status(status).json({ error: { message, ...(details ? { details } : {}),request_id: req.requestId } });
  });
  return app;
}
