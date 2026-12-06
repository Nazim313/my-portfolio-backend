import crypto from 'node:crypto';
import { fail } from '../utils/errors.js';
export function security(auth,config) {
  const cookieName = config.secureCookie ? '__Secure-portfolio_session' : 'portfolio_session';
  const cookieOptions = { httpOnly: true, secure: config.secureCookie, sameSite: config.COOKIE_SAME_SITE, path: '/api/v1', maxAge: config.SESSION_HOURS*3600000 };
  const origin = (req,_res,next) => {
    if (!config.origins.includes(req.get('origin'))) fail(403,'Request origin is not allowed');
    next();
  };
  const requireAuth = async (req,res,next) => {
    res.set('Cache-Control','private, no-store');
    req.sessionToken = req.cookies[cookieName];
    req.user = await auth.session(req.sessionToken);
    if (!req.user) fail(401,'Please sign in');
    next();
  };
  const csrf = (req,_res,next) => {
    const expected = Buffer.from(auth.csrf(req.sessionToken));
    const received = Buffer.from(req.get('x-csrf-token') ?? '');
    if (received.length !== expected.length || !crypto.timingSafeEqual(received,expected)) fail(403,'Invalid CSRF token. Reload and try again.');
    next();
  };
  return { cookieName,cookieOptions,origin,requireAuth,csrf };
}
