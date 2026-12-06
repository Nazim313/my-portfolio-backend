import { pathToFileURL } from 'node:url';
import { parseConfig } from '../src/config/env.js';
import { createPool } from '../src/db/pool.js';
import { ContentService } from '../src/services/content.js';
import { definitions,parseContent } from '../src/validators/content.js';

export const upgradeServices = [
  { slug: 'app-development',title: 'App development',summary: 'Application planning and development, with a focus on useful features, clear interfaces, and a practical path from idea to product.',display_order: 0 },
  { slug: 'digital-marketing-growth',title: 'Digital marketing & growth',summary: 'Support for digital visibility through SEO, social media, and marketing work that connects brands with the people they serve.',display_order: 1 },
  { slug: 'business-development',title: 'Business development',summary: 'Brand promotion and business development support to turn opportunities into clear priorities, useful relationships, and practical next steps.',display_order: 2 }
];
const payload = (kind,record) => Object.fromEntries(['slug','display_order','version',...Object.keys(definitions[kind].fields)].filter(key => record[key] !== undefined).map(key => [key,record[key]]));

export function buildUpgradeDrafts(profile = {},settings = {},siteUrl = 'https://nazim-ul-hasan-portfolio.vercel.app') {
  const biography = String(profile.biography ?? '').replace(/\r\n/g,'\n').trim();
  const sentences = biography.split(/(?<=[.!?])\s+(?=[A-Z])/);
  const paragraphs = biography.includes('\n\n') ? biography : sentences.reduce((parts,sentence,index) => {
    if (index%2 === 0) parts.push(sentence); else parts[parts.length-1] += ` ${sentence}`;
    return parts;
  },[]).join('\n\n');
  return {
    profile: parseContent('profile',{
      ...payload('profile',profile),slug: 'profile',full_name: profile.full_name || 'Nazim Ul Hasan',
      headline: 'App Development & Digital Growth',
      introduction: 'I’m Nazim Ul Hasan, working across application development, digital marketing, and business growth. My experience includes building with bdapps, mentoring developers, coordinating community learning, and supporting brand promotion and business development. I connect technical ideas with practical, people-focused growth.',
      biography: paragraphs
    }),
    settings: parseContent('settings',{ ...payload('settings',settings),slug: 'settings',site_title: settings.site_title || 'Nazim Ul Hasan',site_url: siteUrl })
  };
}

export async function prepareUpgradeDrafts({ pool,content,write = false,siteUrl }) {
  const [[admin]] = await pool.query('SELECT id FROM administrators ORDER BY id LIMIT 1');
  if (!admin) throw new Error('Create your administrator before preparing drafts.');
  const current = {};
  for (const kind of ['profile','settings']) current[kind] = (await content.list(kind,{ limit: 1 })).items[0];
  const drafts = buildUpgradeDrafts(current.profile,current.settings,siteUrl);
  let pending = 0;
  for (const [kind,draft] of Object.entries(drafts)) {
    const existing = current[kind];
    if (existing && JSON.stringify(parseContent(kind,payload(kind,existing))) === JSON.stringify(draft)) continue;
    pending++;
    if (write) await content.save(kind,draft,admin.id,existing?.id ?? null);
  }
  for (const draft of upgradeServices) {
    const [[existing]] = await pool.execute("SELECT id FROM content_entries WHERE kind='services' AND slug=?",[draft.slug]);
    if (existing) continue;
    pending++;
    if (write) await content.save('services',draft,admin.id);
  }
  const skills = (await content.list('skills',{ search: 'Workshop Managment',limit: 100 })).items;
  for (const skill of skills.filter(record => record.name === 'Workshop Managment')) {
    pending++;
    if (write) await content.save('skills',{ ...payload('skills',skill),name: 'Workshop Management' },admin.id,skill.id);
  }
  const achievements = (await content.list('achievements',{ search: 'YUNet',limit: 100 })).items;
  const reviewNotes = achievements.some(record => /YUNet/i.test(`${record.title ?? ''} ${record.organization ?? ''}`) && /November\s*2024/i.test(record.description ?? '') && record.achievement_date === '2024-12-02')
    ? ['Verify YUNet timing: its narrative and stored date differ. No dates were changed.'] : [];
  return { pending,written: write ? pending : 0,reviewNotes };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some(arg => !['--write','--site-url'].includes(arg) && args[args.indexOf(arg)-1] !== '--site-url')) throw new Error('Usage: node scripts/prepare-upgrade-drafts.js [--write] [--site-url https://your-origin.example]');
  const index = args.indexOf('--site-url');
  if (index !== -1 && !args[index+1]) throw new Error('--site-url requires a public website origin.');
  const siteUrl = index === -1 ? undefined : args[index+1];
  const pool = createPool(parseConfig(process.env));
  try {
    const result = await prepareUpgradeDrafts({ pool,content: new ContentService(pool),write: args.includes('--write'),siteUrl });
    console.log(args.includes('--write') ? `Saved ${result.written} working drafts. Review and publish from /admin. Nothing was published.` : `${result.pending} draft updates prepared. Run again with --write to save them. Nothing was changed.`);
    for (const note of result.reviewNotes) console.log(`Owner review: ${note}`);
  } finally { await pool.end(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
