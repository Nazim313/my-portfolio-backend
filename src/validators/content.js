import { z } from 'zod';
export const kinds = ['profile', 'projects', 'services', 'experience', 'skills', 'achievements', 'community', 'social-links', 'settings', 'blog'];
const text = (max = 200) => z.string().trim().max(max).default('');
const required = (max = 200) => z.string().trim().min(1).max(max);
const url = z.union([z.literal(''), z.url().max(2048).refine(v => ['http:', 'https:'].includes(new URL(v).protocol), 'Use an HTTP or HTTPS URL')]).default('');
const media = z.number().int().positive().nullable().default(null);
const date = z.iso.date().nullable().default(null);
const common = { slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(160), display_order: z.number().int().min(-100000).max(100000).default(0) };
export const definitions = {
  profile: { table: 'profiles', fields: { full_name: required(160), headline: required(300), introduction: text(5000), biography: text(20000), location: text(160), email: z.union([z.literal(''), z.email().max(254)]).default(''), photo_id: media, resume_id: media, resume_url: url, availability: text(160), seo_title: text(160), seo_description: text(300) } },
  projects: { table: 'projects', fields: { title: required(), summary: text(2000), description: text(30000), role: text(160), challenge: text(5000), solution: text(10000), outcomes: text(5000), category: text(160), cover_id: media, live_url: url, repository_url: url, lifecycle: z.enum(['concept','in_development','completed','live']).default('concept'), featured: z.boolean().default(false) } },
  services: { table: 'service_offerings', fields: { title: required(160), summary: required(600) } },
  experience: { table: 'experience', fields: { organization: required(), role: required(), description: text(20000), start_date: date, end_date: date, is_current: z.boolean().default(false), logo_id: media } },
  skills: { table: 'skills', fields: { name: required(160), category: required(160), proficiency: text(100) } },
  achievements: { table: 'achievements', fields: { title: required(), organization: text(), description: text(20000), achievement_date: date, image_id: media, verification_url: url } },
  community: { table: 'community', fields: { title: required(), organization: text(), role: text(), activity_date: date, description: text(20000), image_id: media } },
  'social-links': { table: 'social_links', fields: { label: required(100), url: url.refine(v => v.length > 0, 'URL is required') } },
  settings: { table: 'settings', fields: { site_title: required(160), footer_note: text(300), site_url: url.refine(v => !v || (new URL(v).pathname === '/' && !new URL(v).search && !new URL(v).hash && !new URL(v).username && !new URL(v).password), 'Use only your website origin, such as https://example.com') } },
  blog: { table: 'blog_posts', fields: { title: required(), excerpt: text(2000), body: required(50000), author: text(160), category: text(160), cover_id: media, cover_alt: text(300), seo_title: text(160), seo_description: text(300), focus_keyword: text(160), canonical_url: url, noindex: z.boolean().default(false) } }
};
export function parseContent(kind, body) {
  const def = definitions[kind];
  if (!def) return null;
  const extra = kind === 'projects' ? { technologies: z.array(required(80)).max(30).default([]), gallery: z.array(z.number().int().positive()).max(20).default([]) } : {};
  const schema = z.object({ ...common, ...def.fields, ...extra, version: z.number().int().positive().optional() }).strict().superRefine((d, ctx) => {
    if (['profile','settings'].includes(kind) && d.slug !== kind) ctx.addIssue({ code: 'custom', path: ['slug'], message: `Slug must be ${kind}` });
    if (kind === 'experience' && d.start_date && d.end_date && d.end_date < d.start_date) ctx.addIssue({ code: 'custom', path: ['end_date'], message: 'End date precedes start date' });
    if (kind === 'experience' && d.is_current && d.end_date) ctx.addIssue({ code: 'custom', path: ['end_date'], message: 'A current role cannot have an end date' });
    if (kind === 'projects' && (new Set(d.technologies).size !== d.technologies.length || new Set(d.gallery).size !== d.gallery.length)) ctx.addIssue({ code: 'custom', message: 'Remove duplicate technologies or gallery images' });
  });
  return schema.parse(body);
}
export function mediaIds(doc) {
  return [...new Set([...Object.entries(doc).filter(([k,v]) => k.endsWith('_id') && Number.isInteger(v) && !['id','entry_id','published_revision_id'].includes(k)).map(([,v]) => v), ...(doc.gallery ?? [])])];
}
