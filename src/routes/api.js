import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { kinds } from '../validators/content.js';
import { fail } from '../utils/errors.js';
export function apiRouter({ pool,content,auth,media,guard }) {
  const r = Router();
  const ok = (res,data,status = 200) => res.status(status).json({ data });
  const id = s => z.coerce.number().int().positive().parse(s);
  const version = body => z.object({ version: z.number().int().positive() }).strict().parse(body).version;
  const password = z.string().min(1).max(72).refine(v => Buffer.byteLength(v,'utf8') <= 72,'Password must be at most 72 UTF-8 bytes');
  r.get('/health',async (_req,res) => { await pool.query('SELECT 1'); ok(res,{ status: 'ok' }); });
  r.get('/portfolio',async (req,res) => {
    const view = z.enum(['full','summary']).parse(req.query.view ?? 'full');
    res.set('Cache-Control','no-store');
    ok(res,await (view === 'summary' ? content.portfolioSummary() : content.portfolio()));
  });
  for (const kind of kinds) {
    r.get(`/${kind}`,async (req,res) => {
      res.set('Cache-Control','no-store'); const data = (await content.portfolio())[kind];
      if (Array.isArray(data)) {
        const page = z.coerce.number().int().min(1).max(100000).parse(req.query.page ?? 1);
        const limit = z.coerce.number().int().min(1).max(100).parse(req.query.limit ?? 30);
        return ok(res,{ items: data.slice((page-1)*limit,page*limit),total: data.length,page,limit });
      }
      ok(res,data);
    });
  }
  r.get('/projects/:slug',async (req,res) => {
    res.set('Cache-Control','no-store'); ok(res,await content.project(req.params.slug));
  });
  r.get('/blog/:slug',async (req,res) => {
    res.set('Cache-Control','no-store'); ok(res,await content.post(req.params.slug));
  });
  r.post('/auth/login',guard.origin,async (req,res) => {
    const credentials = z.object({ email: z.email().max(254).transform(v => v.toLowerCase()),password }).strict().parse(req.body);
    const result = await auth.login(credentials.email,credentials.password,req.ip);
    // Revoke any prior browser session when replacing it.
    if (req.cookies[guard.cookieName]) await auth.logout(req.cookies[guard.cookieName]);
    res.cookie(guard.cookieName,result.token,guard.cookieOptions);
    res.set('Cache-Control','no-store'); ok(res,{ user: result.user,csrf: result.csrf });
  });
  r.post('/auth/logout',guard.requireAuth,guard.origin,guard.csrf,async (req,res) => {
    await auth.logout(req.sessionToken); const { maxAge: _age,...clear } = guard.cookieOptions;
    res.clearCookie(guard.cookieName,clear); ok(res,{ logged_out: true });
  });
  r.get('/media/:id',async (req,res) => {
    // Never cache private files or formerly published media in a shared proxy.
    res.set('Cache-Control','private, no-store');
    const user = await auth.session(req.cookies[guard.cookieName]);
    const m = await media.get(id(req.params.id),!!user);
    res.set('Cross-Origin-Resource-Policy','cross-origin');
    res.type(m.mime_type);
    res.set('Content-Security-Policy',"default-src 'none'; sandbox");
    if (m.mime_type === 'application/pdf') res.attachment('resume.pdf');
    res.sendFile(m.path,{ dotfiles: 'deny' },err => { if (err && !res.headersSent) res.status(404).json({ error: { message: 'Media not found' } }); });
  });
  r.use('/admin',guard.requireAuth);
  r.use('/admin',(req,res,next) => {
    if (['GET','HEAD','OPTIONS'].includes(req.method)) return next();
    guard.origin(req,res,() => guard.csrf(req,res,next));
  });
  r.get('/admin/me',(req,res) => ok(res,{ user: req.user,csrf: auth.csrf(req.sessionToken) }));
  r.get('/admin/overview',async (_req,res) => ok(res,await content.stats()));
  r.get('/admin/preview',async (_req,res) => ok(res,await content.portfolio(true)));
  r.post('/admin/password',async (req,res) => {
    const { current_password,new_password } = z.object({ current_password: password,new_password: password.refine(v => v.length >= 12,'Password must contain at least 12 characters') }).strict().parse(req.body);
    if (current_password === new_password) fail(422,'Choose a different password');
    await auth.changePassword(req.user.id,current_password,new_password);
    const { maxAge: _age,...clear } = guard.cookieOptions; res.clearCookie(guard.cookieName,clear);
    ok(res,{ sign_in_required: true });
  });
  const upload = multer({ storage: multer.memoryStorage(),limits: { fileSize: 8*1024*1024,files: 1,fields: 0 } });
  r.post('/admin/uploads',upload.single('file'),async (req,res) => ok(res,await media.upload(req.file,req.user.id),201));
  r.get('/admin/media',async (req,res) => ok(res,await media.list(z.coerce.number().int().min(1).max(100000).parse(req.query.page ?? 1))));
  r.delete('/admin/media/:id',async (req,res) => { await media.remove(id(req.params.id),req.user.id); res.status(204).end(); });
  r.param('kind',(req,_res,next,value) => { if (!kinds.includes(value)) fail(404,'Content category not found'); next(); });
  r.get('/admin/:kind',async (req,res) => {
    const query = z.object({ page: z.coerce.number().int().min(1).max(100000).default(1),limit: z.coerce.number().int().min(1).max(100).default(30),search: z.string().max(100).default(''),status: z.enum(['all','draft','published']).default('all') }).parse(req.query);
    ok(res,await content.list(req.params.kind,query));
  });
  r.post('/admin/:kind',async (req,res) => {
    if (req.body?.version !== undefined) fail(422,'New content must not include a version');
    ok(res,await content.save(req.params.kind,req.body,req.user.id),201);
  });
  r.get('/admin/:kind/:id',async (req,res) => ok(res,await content.draft(pool,req.params.kind,id(req.params.id))));
  r.put('/admin/:kind/:id',async (req,res) => {
    if (!req.body?.version) fail(422,'The current version is required');
    ok(res,await content.save(req.params.kind,req.body,req.user.id,id(req.params.id)));
  });
  r.delete('/admin/:kind/:id',async (req,res) => { await content.remove(req.params.kind,id(req.params.id),version(req.body),req.user.id); res.status(204).end(); });
  for (const action of ['publish','unpublish']) r.patch(`/admin/:kind/:id/${action}`,async (req,res) => ok(res,await content.publish(req.params.kind,id(req.params.id),version(req.body),req.user.id,action === 'publish')));
  r.get('/admin/:kind/:id/revisions',async (req,res) => ok(res,await content.revisions(req.params.kind,id(req.params.id))));
  r.post('/admin/:kind/:id/restore/:revision',async (req,res) => ok(res,await content.restore(req.params.kind,id(req.params.id),id(req.params.revision),version(req.body),req.user.id)));
  return r;
}
