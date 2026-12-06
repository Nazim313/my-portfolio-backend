import 'dotenv/config';
import path from 'node:path';
import { z } from 'zod';

export function parseConfig(env) {
  const schema = z.object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    DB_HOST: z.string().default('127.0.0.1'), DB_PORT: z.coerce.number().int().default(3306),
    DB_USER: z.string().min(1), DB_PASSWORD: z.string().default(''), DB_NAME: z.string().min(1), DB_SOCKET: z.string().optional(),
    DB_POOL_SIZE: z.coerce.number().int().min(1).max(20).default(5),
    SESSION_SECRET: z.string().min(48), SESSION_HOURS: z.coerce.number().int().min(1).max(24).default(12),
    FRONTEND_ORIGINS: z.string().min(1),
    PUBLIC_SITE_URL: z.union([z.literal(''), z.url().refine(value => {
      const url = new URL(value);
      return ['http:', 'https:'].includes(url.protocol) && url.pathname === '/' && !url.search && !url.hash && !url.username && !url.password;
    }, 'PUBLIC_SITE_URL must be an HTTP(S) origin without a path or credentials')]).default(''),
    COOKIE_SECURE: z.enum(['true', 'false']).default('true'),
    COOKIE_SAME_SITE: z.enum(['strict', 'lax', 'none']).default('lax'),
    TRUST_PROXY: z.coerce.number().int().min(0).max(3).default(0),
    STORAGE_PATH: z.string().default('./storage')
  });
  const c = schema.parse(env);
  c.origins = c.FRONTEND_ORIGINS.split(',').map(s => new URL(s.trim()).origin);
  c.secureCookie = c.COOKIE_SECURE === 'true';
  c.publicSiteUrl = c.PUBLIC_SITE_URL ? new URL(c.PUBLIC_SITE_URL).origin : '';
  if (c.NODE_ENV === 'production' && (!c.secureCookie || c.origins.some(s => !s.startsWith('https://')))) {
    throw new Error('Production requires secure cookies and HTTPS frontend origins.');
  }
  if (c.COOKIE_SAME_SITE === 'none' && !c.secureCookie) throw new Error('SameSite=None requires secure cookies.');
  if (c.NODE_ENV === 'production' && c.publicSiteUrl && !c.publicSiteUrl.startsWith('https://')) throw new Error('Production PUBLIC_SITE_URL requires HTTPS.');
  c.storage = path.resolve(c.STORAGE_PATH);
  return c;
}
