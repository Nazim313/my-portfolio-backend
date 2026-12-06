import { Router } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { styles,themeScript,clientScript } from '../public/assets.js';

export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g,c => ({ '&': '&amp;','<': '&lt;','>': '&gt;','"': '&quot;',"'": '&#39;' })[c]);
const e = escapeHtml;
const list = value => Array.isArray(value) ? value : [];
const nonblank = value => typeof value === 'string' && value.trim().length > 0;
function safeHref(value,{ local = true } = {}) {
  if (!nonblank(value)) return '';
  try {
    if (local && value.startsWith('/') && !value.startsWith('//') && !value.includes('\\')) return value;
    const url = new URL(value);
    return ['https:','http:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}
function inline(text) {
  const pattern = /\[([^\]]+)\]\((https?:\/\/[^\s)]+|\/(?!\/)[^\s)]*)\)/g;
  let html = '',end = 0;
  for (const match of text.matchAll(pattern)) {
    html += e(text.slice(end,match.index));
    const url = safeHref(match[2]);
    html += url ? `<a href="${e(url)}" rel="noopener">${e(match[1])}</a>` : e(match[0]);
    end = match.index + match[0].length;
  }
  return html + e(text.slice(end));
}
export function renderBody(body) {
  return String(body ?? '').replace(/\r\n/g,'\n').split(/\n\s*\n/).filter(b => b.trim()).map(block => {
    const lines = block.trim().split('\n');
    if (lines.some(l => /^(#{2,3}\s|[-*]\s)/.test(l))) {
      let html = '',bullets = [];
      const flush = () => { if (bullets.length) { html += `<ul>${bullets.join('')}</ul>`;bullets = []; } };
      for (const line of lines) {
        const heading = /^(#{2,3})\s+(.+)$/.exec(line);
        const bullet = /^[-*]\s+(.+)$/.exec(line);
        if (bullet) bullets.push(`<li>${inline(bullet[1])}</li>`);
        else { flush();html += heading ? `<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>` : `<p>${inline(line)}</p>`; }
      }
      flush();return html;
    }
    return `<p>${inline(block.trim().replaceAll('\n',' '))}</p>`;
  }).join('\n');
}
function isoDate(value) {
  if (!value) return '';
  const raw = typeof value === 'string' && /^\d{4}-\d\d-\d\d \d\d:/.test(value) ? value.replace(' ','T')+'Z' : value;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}
function dateLabel(value) {
  const date = isoDate(value);
  return date ? new Intl.DateTimeFormat('en',{ month: 'short',year: 'numeric',timeZone: 'UTC' }).format(new Date(date)) : '';
}
function displayName(value = '') {
  const name = String(value).trim();
  return name && name === name.toUpperCase() ? name.toLowerCase().replace(/(^|\s)\p{L}/gu,s => s.toUpperCase()) : name;
}
function biographyParagraphs(raw) {
  const text = String(raw ?? '').trim();
  const paragraphs = text.split(/\n\s*\n/).filter(paragraph => paragraph.trim());
  if (paragraphs.length !== 1 || (text.match(/\S+/g)?.length ?? 0) <= 100) return paragraphs;
  const result = [];
  let current = '';
  for (const sentence of paragraphs[0].split(/(?<=[.!?])\s+/)) {
    current = current ? `${current} ${sentence}` : sentence;
    if ((current.match(/\S+/g)?.length ?? 0) >= 40) { result.push(current);current = ''; }
  }
  if (current) result.push(current);
  return result;
}
function mediaUrl(id,base = '') {
  const n = Number(id);
  return Number.isSafeInteger(n) && n > 0 ? `${base}/api/v1/media/${n}` : '';
}
function resumeUrl(profile = {}) { return mediaUrl(profile.resume_id) || safeHref(profile.resume_url,{ local: false }); }
function mailUrl(profile = {}) { return nonblank(profile.email) ? `mailto:${encodeURIComponent(profile.email.trim())}` : ''; }
function link(href,label,className = '',extra = '') { return href ? `<a href="${e(href)}"${className ? ` class="${e(className)}"` : ''}${extra ? ` ${extra}` : ''}>${e(label)}</a>` : ''; }
function socials(portfolio) { return list(portfolio['social-links']).filter(s => safeHref(s.url,{ local: false })); }
function socialLinks(portfolio) { return `<div class="social-links">${socials(portfolio).map(s => link(safeHref(s.url,{ local: false }),s.label,'','rel="noopener noreferrer" target="_blank"')).join('')}</div>`; }
function section(id,label,title,body) { return `<section id="${id}" class="section" aria-labelledby="${id}-heading"><p class="eyebrow">${e(label)}</p><h2 id="${id}-heading">${e(title)}</h2>${body}</section>`; }
function lifecycle(value) { return ({ concept: 'Concept',in_development: 'In progress',completed: 'Completed',live: 'Live' })[value] || ''; }
function tags(values) { return list(values).length ? `<ul class="tag-list" aria-label="Technologies">${list(values).map(t => `<li class="tag">${e(t)}</li>`).join('')}</ul>` : ''; }
function image(id,alt,className = '',eager = false) {
  const src = mediaUrl(id);
  return src ? `<img src="${src}" alt="${e(alt)}"${className ? ` class="${className}"` : ''} loading="${eager ? 'eager' : 'lazy'}" decoding="async"${eager ? ' fetchpriority="high"' : ''}>` : '';
}
function navigation(portfolio,home,expanded = false) {
  const prefix = home ? '' : '/';
  const items = portfolio.profile ? [
    ...(list(portfolio.projects).length ? [['work','Work']] : []),
    ...(list(portfolio.services).length ? [['services','Services']] : []),
    ...(list(portfolio.experience).length ? [['experience','Experience']] : []),
    ...(nonblank(portfolio.profile?.biography) ? [['about','About']] : []),
    ...(expanded && list(portfolio.skills).length ? [['expertise','Expertise']] : []),
    ...(expanded && list(portfolio.achievements).length ? [['recognition','Recognition']] : []),
    ...(expanded && list(portfolio.community).length ? [['community','Community']] : []),
    ...(expanded && list(portfolio.blog).length ? [['articles','Articles']] : []),
    ...(portfolio.profile ? [['contact','Contact']] : [])
  ] : [];
  const links = items.map(([id,title]) => link(`${prefix}#${id}`,title)).join('');
  return (home ? '' : link('/','Portfolio'))+links;
}
function footer(portfolio,siteTitle) {
  const p = portfolio.profile ?? {};
  const note = portfolio.settings?.footer_note;
  const linkedin = socials(portfolio).find(s => s.label?.toLowerCase() === 'linkedin' || /(^|\.)linkedin\.com$/.test(new URL(s.url).hostname));
  return `<footer class="site-footer"><div class="container">${nonblank(note) ? `<p class="footer-note">${e(note)}</p>` : ''}<div class="footer-row"><p>© ${new Date().getUTCFullYear()} ${e(displayName(p.full_name) || siteTitle)}</p><nav class="footer-links" aria-label="Footer">${p.full_name ? link('/#contact','Contact') : ''}${link(resumeUrl(p),'Resume','',p.resume_id ? '' : 'rel="noopener noreferrer" target="_blank"')}${linkedin ? link(safeHref(linkedin.url,{ local: false }),'LinkedIn','','rel="noopener noreferrer" target="_blank"') : ''}</nav></div></div></footer>`;
}
const styleHash = crypto.createHash('sha256').update(styles).digest('base64');
function shell({ title,description = '',canonical,siteTitle,portfolio = {},body,schema,noindex = false,image: shareImage = '',article = false,home = false },res) {
  const nonce = crypto.randomBytes(18).toString('base64');
  const nav = navigation(portfolio,home);
  const mobileNav = navigation(portfolio,home,true);
  res.set('Content-Security-Policy',`default-src 'none'; style-src 'sha256-${styleHash}'; img-src 'self' https: http:; script-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; upgrade-insecure-requests`);
  // Keep upstream hosting/CDN email rewriting from changing mailto links or
  // injecting scripts that cannot satisfy this page's nonce-based CSP.
  res.set('Cache-Control','no-store, no-transform');
  res.set('X-Robots-Tag',noindex ? 'noindex, follow' : 'index, follow');
  res.set('Link',`<${canonical}>; rel="canonical"`);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#111318"><title>${e(title)}</title><meta name="description" content="${e(description)}"><meta name="robots" content="${noindex ? 'noindex, follow' : 'index, follow'}"><link rel="canonical" href="${e(canonical)}"><link rel="icon" type="image/svg+xml" href="/favicon.svg"><meta property="og:site_name" content="${e(siteTitle)}"><meta property="og:title" content="${e(title)}"><meta property="og:description" content="${e(description)}"><meta property="og:url" content="${e(canonical)}"><meta property="og:type" content="${article ? 'article' : 'website'}"><meta name="twitter:card" content="${shareImage ? 'summary_large_image' : 'summary'}">${shareImage ? `<meta property="og:image" content="${e(shareImage)}"><meta name="twitter:image" content="${e(shareImage)}">` : ''}<style>${styles}</style><script nonce="${nonce}">${themeScript}</script>${schema ? `<script nonce="${nonce}" type="application/ld+json">${JSON.stringify(schema).replaceAll('<','\\u003c')}</script>` : ''}</head><body><!--email_off--><a class="skip-link" href="#main-content">Skip to content</a><header><div class="container header-inner">${link('/',siteTitle,'brand')}<nav class="desktop-nav" aria-label="Main navigation">${nav}</nav>${mobileNav ? `<details class="mobile-menu"><summary>Menu</summary><nav aria-label="Mobile navigation">${mobileNav}</nav></details>` : '<span class="header-spacer"></span>'}<button class="theme-toggle" type="button" data-theme-toggle hidden aria-label="Switch theme">◐</button></div></header><main id="main-content" tabindex="-1" class="container">${body}</main>${footer(portfolio,siteTitle)}<script nonce="${nonce}">${clientScript}</script><!--/email_off--></body></html>`;
}
function projectCard(p) {
  const href = `/projects/${encodeURIComponent(p.slug)}`;
  return `<article class="card">${image(p.cover_id,`${p.title || 'Project'} preview`,'card-image')}<p class="eyebrow">${e(p.category || 'Selected work')}</p><h3>${link(href,p.title || p.slug)}</h3>${lifecycle(p.lifecycle) ? `<p class="status">${lifecycle(p.lifecycle)}</p>` : ''}${p.summary ? `<p class="muted">${e(p.summary)}</p>` : ''}${p.role ? `<p class="muted">My role: ${e(p.role)}</p>` : ''}${tags(p.technologies)}${link(href,'Explore project →','card-link')}</article>`;
}
function blogCard(p) {
  const href = `/blog/${encodeURIComponent(p.slug)}`;
  return `<article class="card">${image(p.cover_id,p.cover_alt || `${p.title || 'Article'} cover`,'card-image')}<p class="eyebrow">${e(p.category || 'Writing')}</p><h3>${link(href,p.title || p.slug)}</h3>${p.excerpt ? `<p class="muted">${e(p.excerpt)}</p>` : ''}${p.reading_minutes ? `<p class="byline">${e(p.reading_minutes)} min read</p>` : ''}${link(href,'Read article →','card-link')}</article>`;
}
function homepage(portfolio) {
  const p = portfolio.profile;
  if (!p) return '<div class="empty-state"><p class="eyebrow">Personal portfolio</p><h1>A new chapter is taking shape.</h1><p class="muted">The portfolio is being prepared. Please check back soon.</p></div>';
  const projects = list(portfolio.projects),services = list(portfolio.services),experience = list(portfolio.experience),skills = list(portfolio.skills),achievements = list(portfolio.achievements),community = list(portfolio.community),posts = list(portfolio.blog);
  const name = displayName(p.full_name);
  const hero = `<section class="hero${p.photo_id ? '' : ' hero-no-photo'}" aria-labelledby="hero-heading"><div class="hero-copy">${p.availability ? `<p class="eyebrow">${e(p.availability)}</p>` : ''}<div class="hero-identity"><div class="hero-photo">${image(p.photo_id,`Portrait of ${name}`,'portrait',true)}</div><h1 class="hero-name" id="hero-heading">${e(name)}</h1></div>${p.headline ? `<p class="hero-role">${e(p.headline)}</p>` : ''}${p.introduction ? `<p class="hero-intro">${e(p.introduction)}</p>` : ''}<div class="hero-actions">${projects.length ? link('#work','View work','button primary') : ''}${link(mailUrl(p),'Work with me',`button${projects.length ? '' : ' primary'}`)}${link(resumeUrl(p),'Resume','button',p.resume_id ? '' : 'rel="noopener noreferrer" target="_blank"')}</div><div class="hero-meta">${p.location ? `<span>${e(p.location)}</span>` : ''}${socials(portfolio).filter(s => s.label?.toLowerCase() === 'linkedin').map(s => link(safeHref(s.url,{ local: false }),'LinkedIn ↗','','rel="noopener noreferrer" target="_blank"')).join('')}</div></div></section>`;
  let body = hero;
  if (projects.length) {
    const selected = [...projects.filter(item => item.featured),...projects.filter(item => !item.featured)].slice(0,3);
    body += section('work','Selected work','Ideas, built into practice.',`<div class="grid">${selected.map(projectCard).join('')}</div>`);
  }
  if (services.length) body += section('services','Services','How I can help.',`<div class="grid">${services.slice(0,3).map(s => `<article class="card"><h3>${e(s.title)}</h3><p class="muted">${e(s.summary)}</p>${link(mailUrl(p),`Discuss ${s.title}`,'card-link')}</article>`).join('')}</div>`);
  if (experience.length) body += section('experience','Experience','Work, growth, and contribution.',experience.map(item => `<article class="timeline-item"><div class="timeline-date">${e([dateLabel(item.start_date),item.is_current ? 'Present' : dateLabel(item.end_date)].filter(Boolean).join(' — '))}</div><div class="timeline-content">${image(item.logo_id,`${item.organization} logo`,'recognition-image')}<h3>${e(item.role)}</h3><p class="organization">${e(item.organization)}</p>${renderBody(item.description)}</div></article>`).join(''));
  if (nonblank(p.biography)) {
    const paragraphs = biographyParagraphs(p.biography);
    body += section('about','About','A little about me.',`<div class="about-text">${paragraphs.slice(0,2).map(text => `<p>${e(text)}</p>`).join('')}${paragraphs.length > 2 ? `<details class="about-more"><summary>More about me</summary>${paragraphs.slice(2).map(text => `<p>${e(text)}</p>`).join('')}</details>` : ''}</div>`);
  }
  if (skills.length) {
    const groups = new Map();
    for (const item of skills) { const key = item.category || 'Skills';if (!groups.has(key)) groups.set(key,[]);groups.get(key).push(item); }
    body += section('expertise','Expertise','Skills that connect the work.',`<div class="grid">${[...groups].map(([name,items]) => `<article class="card"><h3>${e(name)}</h3><ul class="tag-list">${items.map(s => `<li class="tag">${e(s.name)}${s.proficiency ? ` · ${e(s.proficiency)}` : ''}</li>`).join('')}</ul></article>`).join('')}</div>`);
  }
  if (achievements.length) body += section('recognition','Recognition','Milestones along the way.',`<div class="grid">${achievements.map(a => `<article class="card">${image(a.image_id,`${a.title} recognition`,'recognition-image')}<h3>${e(a.title)}</h3><p class="byline">${e([a.organization,dateLabel(a.achievement_date)].filter(Boolean).join(' · '))}</p>${a.description ? `<p class="muted">${e(a.description)}</p>` : ''}${link(safeHref(a.verification_url),'View recognition ↗','card-link','rel="noopener noreferrer" target="_blank"')}</article>`).join('')}</div>`);
  if (community.length) body += section('community','Community','Sharing what I learn.',`<div class="grid">${community.map(c => `<article class="card">${image(c.image_id,`${c.title} community activity`,'card-image')}<h3>${e(c.title)}</h3><p class="byline">${e([c.organization,c.role,dateLabel(c.activity_date)].filter(Boolean).join(' · '))}</p><p class="muted">${e(c.description)}</p></article>`).join('')}</div>`);
  if (posts.length) body += section('articles','Writing','Ideas and lessons.',`<div class="grid">${posts.slice(0,3).map(blogCard).join('')}</div><p class="pagination">${link('/blog','All writing →')}</p>`);
  body += section('contact','Contact','Let’s build something useful.',`<div class="card contact-panel">${p.location ? `<p class="muted">${e(p.location)}</p>` : ''}${mailUrl(p) ? `<p>${link(mailUrl(p),p.email)}</p>` : ''}<div class="actions">${link(mailUrl(p),'Work with me','button primary')}${link(resumeUrl(p),'Resume','button',p.resume_id ? '' : 'rel="noopener noreferrer" target="_blank"')}${p.email ? `<button class="button" type="button" data-copy-email="${e(p.email)}" hidden>Copy email</button>` : ''}</div>${socialLinks(portfolio)}${p.email ? '<p id="copy-status" class="copy-feedback" role="status" aria-live="polite"></p>' : ''}${!p.email && !resumeUrl(p) && !socials(portfolio).length ? '<p class="muted">Contact details will be available here soon.</p>' : ''}</div>`);
  return body;
}

export function seoRouter({ content,config }) {
  const r = Router();
  async function context() {
    const portfolio = typeof content.portfolioSummary === 'function' ? await content.portfolioSummary() : await content.portfolio();
    const base = new URL(config.publicSiteUrl || portfolio.settings?.site_url || config.origins[0]).origin;
    return { portfolio,base,siteTitle: displayName(portfolio.settings?.site_title || portfolio.profile?.full_name) || 'Personal portfolio' };
  }
  function renderError(res,status,base,siteTitle,portfolio = {}) {
    const missing = status === 404;
    return res.status(status).type('html').send(shell({ title: `${missing ? 'Page not found' : 'Temporarily unavailable'} · ${siteTitle}`,canonical: `${base}/`,siteTitle,portfolio,noindex: true,body: `<div class="empty-state"><p class="error-code">${status}</p><h1>${missing ? 'This page could not be found.' : 'A brief pause.'}</h1><p class="muted">${missing ? 'The page may have moved or is no longer published.' : 'The portfolio is temporarily unavailable. Please try again shortly.'}</p><div class="actions">${link('/','Back to portfolio','button primary')}${missing ? '' : '<button type="button" class="button" data-retry hidden>Retry</button>'}</div></div>` },res));
  }
  const page = handler => async (req,res,next) => {
    try { await handler(req,res); }
    catch (error) {
      if (error instanceof z.ZodError) return next(error);
      const status = error.status === 404 ? 404 : 503;
      if (status === 503) res.locals.errorCode = error.code || 'PUBLIC_RENDER_FAILED';
      let ctx = { base: config.publicSiteUrl || config.origins[0],siteTitle: 'Personal portfolio',portfolio: {} };
      if (status === 404) { try { ctx = await context(); } catch { /* render a safe standalone error */ } }
      return renderError(res,status,ctx.base,ctx.siteTitle,ctx.portfolio);
    }
  };
  r.get('/portfolio',page(async (_req,res) => {
    const { portfolio,base,siteTitle } = await context();
    const p = portfolio.profile ?? {};
    const canonical = `${base}/`;
    const schema = { '@context': 'https://schema.org','@type': 'ProfilePage',url: canonical,mainEntity: { '@type': 'Person',name: displayName(p.full_name) || siteTitle,url: canonical,...(p.headline ? { description: p.headline } : {}),...(mediaUrl(p.photo_id,base) ? { image: mediaUrl(p.photo_id,base) } : {}),sameAs: socials(portfolio).map(s => safeHref(s.url,{ local: false })) } };
    res.type('html').send(shell({ title: p.seo_title || `${siteTitle} · App Development & Digital Growth`,description: p.seo_description || p.introduction || '',canonical,siteTitle,portfolio,body: homepage(portfolio),schema,noindex: !portfolio.profile,image: mediaUrl(p.photo_id,base),home: true },res));
  }));
  r.get('/projects/:slug',page(async (req,res) => {
    const [p,{ portfolio,base,siteTitle }] = await Promise.all([content.project(req.params.slug),context()]);
    const canonical = `${base}/projects/${encodeURIComponent(p.slug)}`;
    const detail = [['My role',p.role],['The challenge',p.challenge],['The approach',p.solution],['The outcome',p.outcomes]].filter(([,v]) => nonblank(v));
    const body = `<article class="article article-main">${link('/#work','← Selected work','back-link')}<p class="eyebrow">${e(p.category || 'Selected work')}</p><h1>${e(p.title)}</h1>${p.summary ? `<p class="excerpt">${e(p.summary)}</p>` : ''}<div class="project-facts">${lifecycle(p.lifecycle) ? `<p class="status">${lifecycle(p.lifecycle)}</p>` : ''}${p.role ? `<p class="muted">My role: ${e(p.role)}</p>` : ''}</div><div class="actions">${link(safeHref(p.live_url),'Visit website ↗','button primary','rel="noopener noreferrer" target="_blank"')}${link(safeHref(p.repository_url),'View repository ↗','button','rel="noopener noreferrer" target="_blank"')}</div>${tags(p.technologies)}${image(p.cover_id,`${p.title} project overview`,'cover',true)}<div class="article-body">${p.description ? `<section class="case-section"><h2>Overview</h2>${renderBody(p.description)}</section>` : ''}${detail.map(([title,text]) => `<section class="case-section"><h2>${title}</h2>${renderBody(text)}</section>`).join('')}</div>${list(p.gallery).length ? `<div class="gallery">${p.gallery.map((id,i) => image(id,`${p.title} — project screenshot ${i+1}`)).join('')}</div>` : ''}</article>`;
    const schema = { '@context': 'https://schema.org','@type': 'CreativeWork',name: p.title,description: p.summary || '',url: canonical,creator: { '@type': 'Person',name: displayName(portfolio.profile?.full_name) || siteTitle },...(isoDate(p.published_at) ? { datePublished: isoDate(p.published_at) } : {}),...(isoDate(p.published_updated_at) ? { dateModified: isoDate(p.published_updated_at) } : {}),...(mediaUrl(p.cover_id,base) ? { image: mediaUrl(p.cover_id,base) } : {}) };
    res.type('html').send(shell({ title: `${p.title} · ${siteTitle}`,description: p.summary || '',canonical,siteTitle,portfolio,body,schema,image: mediaUrl(p.cover_id,base) },res));
  }));
  r.get('/blog',page(async (req,res) => {
    const { portfolio,base,siteTitle } = await context();
    const number = z.coerce.number().int().min(1).max(100000).parse(req.query.page ?? 1);
    const posts = list(portfolio.blog);
    if (number > Math.max(1,Math.ceil(posts.length/12))) return renderError(res,404,base,siteTitle,portfolio);
    const cards = posts.slice((number-1)*12,number*12).map(blogCard).join('');
    const pagination = `<nav class="pagination" aria-label="Blog pages">${number > 1 ? link(`/blog${number === 2 ? '' : `?page=${number-1}`}`,'← Previous') : ''}${number*12 < posts.length ? link(`/blog?page=${number+1}`,'Next →') : ''}</nav>`;
    res.type('html').send(shell({ title: `Writing & ideas · ${siteTitle}`,description: `Articles, ideas, and lessons from ${siteTitle}.`,canonical: `${base}/blog${number > 1 ? `?page=${number}` : ''}`,siteTitle,portfolio,body: `<div class="article-main"><p class="eyebrow">The journal</p><h1>Writing &amp; ideas.</h1>${posts.length ? `<div class="grid">${cards}</div>${pagination}` : '<p class="muted">New writing will appear here soon.</p>'}</div>` },res));
  }));
  r.get('/blog/:slug',page(async (req,res) => {
    const [p,{ portfolio,base,siteTitle }] = await Promise.all([content.post(req.params.slug),context()]);
    const canonical = safeHref(p.canonical_url,{ local: false }) || `${base}/blog/${encodeURIComponent(p.slug)}`;
    const shareImage = mediaUrl(p.cover_id,base);
    const author = p.author || displayName(portfolio.profile?.full_name) || siteTitle;
    const words = String(p.body).match(/\S+/g)?.length ?? 0;
    const date = isoDate(p.published_at),modified = isoDate(p.published_updated_at);
    const schema = { '@context': 'https://schema.org','@type': 'BlogPosting',headline: p.title,description: p.seo_description || p.excerpt,url: canonical,mainEntityOfPage: canonical,author: { '@type': 'Person',name: author },...(date ? { datePublished: date } : {}),...(modified ? { dateModified: modified } : {}),...(shareImage ? { image: [shareImage] } : {}) };
    const body = `<article class="article article-main">${link('/blog','← All writing','back-link')}<p class="eyebrow">${e(p.category || 'Writing')}</p><h1>${e(p.title)}</h1><p class="byline">${e(author)}${date ? ` · <time datetime="${e(date)}">${e(dateLabel(date))}</time>` : ''} · ${Math.max(1,Math.ceil(words/200))} min read</p>${p.excerpt ? `<p class="excerpt">${e(p.excerpt)}</p>` : ''}${image(p.cover_id,p.cover_alt || `${p.title} cover`,'cover',true)}<div class="article-body">${renderBody(p.body)}</div></article>`;
    res.type('html').send(shell({ title: p.seo_title || p.title,description: p.seo_description || p.excerpt,canonical,siteTitle,portfolio,body,schema,noindex: Boolean(p.noindex),image: shareImage,article: true },res));
  }));
  r.get('/sitemap.xml',page(async (_req,res) => {
    const { portfolio,base } = await context();
    const urls = [{ url: `${base}/`,date: portfolio.profile?.published_updated_at || portfolio.profile?.published_at },...(list(portfolio.blog).length ? [{ url: `${base}/blog` }] : []),...list(portfolio.projects).map(p => ({ url: `${base}/projects/${encodeURIComponent(p.slug)}`,date: p.published_updated_at || p.published_at })),...list(portfolio.blog).filter(p => !p.noindex && (!p.canonical_url || p.canonical_url === `${base}/blog/${p.slug}`)).map(p => ({ url: `${base}/blog/${encodeURIComponent(p.slug)}`,date: p.published_updated_at || p.published_at }))];
    res.set('Cache-Control','no-store').type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map(u => `<url><loc>${e(u.url)}</loc>${isoDate(u.date) ? `<lastmod>${isoDate(u.date)}</lastmod>` : ''}</url>`).join('')}</urlset>`);
  }));
  r.get('/robots.txt',page(async (_req,res) => {
    const { base } = await context();
    res.set('Cache-Control','no-store').type('text').send(`User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api/\nAllow: /api/v1/media/\nSitemap: ${base}/sitemap.xml\n`);
  }));
  r.get('/not-found',page(async (_req,res) => {
    const { portfolio,base,siteTitle } = await context();
    return renderError(res,404,base,siteTitle,portfolio);
  }));
  return r;
}
