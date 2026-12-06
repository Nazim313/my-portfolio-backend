import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ContentService } from '../src/services/content.js';
import { buildUpgradeDrafts,prepareUpgradeDrafts,upgradeServices } from '../scripts/prepare-upgrade-drafts.js';

test('homepage summaries preserve public identity and dates without sending article or case-study bodies',async () => {
  const dates = { published_at: '2026-10-01 00:00:00.000',published_updated_at: '2026-10-20 00:00:00.000' };
  const rows = [
    { kind: 'projects',id: 1,...dates,document: { slug: 'work',display_order: 2,title: 'Work',description: 'Private-sized long description '.repeat(100),role: 'Developer',challenge: 'Challenge',solution: 'Solution',outcomes: 'Outcomes',cover_id: 4,lifecycle: 'concept' } },
    { kind: 'blog',id: 2,...dates,document: { slug: 'article',display_order: 0,title: 'Article',body: 'word '.repeat(401),excerpt: '' } },
    { kind: 'services',id: 3,...dates,document: { slug: 'offer',display_order: 0,title: 'An offer',summary: 'Useful service' } }
  ];
  const content = new ContentService({ execute: async () => [rows] });
  const summary = await content.portfolioSummary();
  const project = summary.projects[0];
  for (const field of ['description','challenge','solution','outcomes']) assert.equal(Object.hasOwn(project,field),false,field);
  assert.equal(project.role,'Developer');assert.equal(project.cover_id,4);assert.equal(project.lifecycle,'concept');assert.ok(project.summary.length <= 280);
  assert.equal(project.published_at,dates.published_at);assert.equal(project.published_updated_at,dates.published_updated_at);
  assert.equal(Object.hasOwn(summary.blog[0],'body'),false);assert.equal(summary.blog[0].reading_minutes,3);assert.ok(summary.blog[0].excerpt.length <= 240);
  assert.equal(summary.services[0].title,'An offer');assert.equal(summary.profile,null);
  const full = await content.portfolio();
  assert.equal(full.projects[0].description,rows[0].document.description);assert.equal(full.blog[0].body,rows[1].document.body);
});

test('upgrade draft copy preserves contact, media and biography facts and uses the correct public origin',() => {
  const existing = { slug: 'profile',full_name: 'Nazim Ul Hasan',headline: 'Old headline',email: 'contact@example.test',photo_id: 7,resume_id: 8,biography: 'First fact. Second fact. Third fact. Fourth fact.',version: 4 };
  const drafts = buildUpgradeDrafts(existing,{ slug: 'settings',site_title: 'Existing title',site_url: 'https://nazim-portfolio.vercel.app',version: 3 });
  assert.equal(drafts.profile.headline,'App Development & Digital Growth');
  assert.ok(drafts.profile.introduction.split(/\s+/).length >= 35);assert.ok(drafts.profile.introduction.split(/\s+/).length <= 45);
  assert.equal(drafts.profile.biography,'First fact. Second fact.\n\nThird fact. Fourth fact.');
  for (const field of ['email','photo_id','resume_id','version']) assert.equal(drafts.profile[field],existing[field]);
  assert.equal(drafts.settings.site_url,'https://nazim-ul-hasan-portfolio.vercel.app');assert.equal(drafts.settings.site_title,'Existing title');
});

test('upgrade preparation is read-only by default and saves working drafts without publication',async () => {
  const saved = [];
  const content = { list: async () => ({ items: [] }),save: async (...args) => { saved.push(args); } };
  const pool = { query: async () => [[{ id: 9 }]],execute: async () => [[]] };
  assert.deepEqual(await prepareUpgradeDrafts({ pool,content }),{ pending: 5,written: 0,reviewNotes: [] });assert.equal(saved.length,0);
  assert.deepEqual(await prepareUpgradeDrafts({ pool,content,write: true }),{ pending: 5,written: 5,reviewNotes: [] });
  assert.deepEqual(saved.map(args => args[0]),['profile','settings','services','services','services']);
  assert.ok(saved.every(args => args[2] === 9));
});

test('upgrade preparation leaves existing service offers and already matching draft copy untouched',async () => {
  const drafts = buildUpgradeDrafts();
  const content = { list: async kind => ({ items: [{ ...drafts[kind],id: kind === 'profile' ? 1 : 2 }] }),save: () => assert.fail('No draft needs saving') };
  const pool = { query: async () => [[{ id: 9 }]],execute: async (_sql,args) => { assert.ok(upgradeServices.some(service => service.slug === args[0]));return [[{ id: 3 }]]; } };
  assert.deepEqual(await prepareUpgradeDrafts({ pool,content,write: true }),{ pending: 0,written: 0,reviewNotes: [] });
});

test('upgrade preparation corrects the known skill typo as a draft and flags conflicting dates without editing them',async () => {
  const drafts = buildUpgradeDrafts();
  const skill = { id: 8,slug: 'original-workshop-slug',name: 'Workshop Managment',category: 'Leadership',display_order: 7,version: 3 };
  const award = { title: 'YUNet recognition',description: 'Received in November 2024.',achievement_date: '2024-12-02' };
  const saved = [];
  const content = {
    list: async kind => ({ items: kind === 'skills' ? [skill] : kind === 'achievements' ? [award] : [{ ...drafts[kind],id: 1 }] }),
    save: async (...args) => saved.push(args)
  };
  const pool = { query: async () => [[{ id: 9 }]],execute: async () => [[{ id: 3 }]] };
  const result = await prepareUpgradeDrafts({ pool,content,write: true });
  assert.equal(result.written,1);assert.equal(result.reviewNotes.length,1);
  assert.deepEqual(saved,[['skills',{ slug: skill.slug,display_order: 7,version: 3,name: 'Workshop Management',category: 'Leadership' },9,8]]);
  assert.equal(award.achievement_date,'2024-12-02');assert.ok(!result.reviewNotes[0].includes(award.description));
});
