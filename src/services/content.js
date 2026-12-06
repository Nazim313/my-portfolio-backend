import { transaction } from '../db/pool.js';
import { definitions, kinds, mediaIds, parseContent } from '../validators/content.js';
import { fail } from '../utils/errors.js';
const decode = v => typeof v === 'string' ? JSON.parse(v) : v;
const excerpt = (value,max) => {
  const plain = String(value ?? '').replace(/\s+/g,' ').trim();
  return plain.length > max ? `${plain.slice(0,max-1).trimEnd()}…` : plain;
};
export class ContentService {
  constructor(pool) { this.pool = pool; }
  async draft(db, kind, id) {
    const def = definitions[kind];
    const [rows] = await db.execute(`SELECT e.*, d.* FROM content_entries e JOIN ${def.table} d ON d.entry_id=e.id WHERE e.kind=? AND e.id=?`, [kind,id]);
    if (!rows.length) fail(404, 'Content not found');
    const d = rows[0]; delete d.entry_id;
    d.status = d.published_revision_id ? 'published' : 'draft';
    if (kind === 'projects') {
      const [tech] = await db.execute('SELECT name FROM project_technologies WHERE project_id=? ORDER BY position', [id]);
      const [gallery] = await db.execute('SELECT media_id FROM project_gallery WHERE project_id=? ORDER BY position', [id]);
      d.technologies = tech.map(t => t.name); d.gallery = gallery.map(g => g.media_id); d.featured = Boolean(d.featured);
    }
    if (kind === 'experience') d.is_current = Boolean(d.is_current);
    if (kind === 'blog') d.noindex = Boolean(d.noindex);
    const [latest] = await db.execute('SELECT id FROM content_revisions WHERE entry_id=? ORDER BY id DESC LIMIT 1', [id]);
    d.has_unpublished_changes = !!d.published_revision_id && latest[0]?.id !== d.published_revision_id;
    return d;
  }
  async list(kind, { page = 1, limit = 30, search = '', status = 'all' } = {}) {
    const def = definitions[kind];
    const title = ['title','name','full_name','label','organization','site_title'].find(k => def.fields[k]);
    const where = (search ? ` AND (e.slug LIKE ? OR d.${title} LIKE ?)` : '') + (status === 'all' ? '' : ` AND e.published_revision_id IS ${status === 'published' ? 'NOT ' : ''}NULL`);
    const args = search ? [kind, `%${search}%`, `%${search}%`] : [kind];
    const from = `content_entries e JOIN ${def.table} d ON d.entry_id=e.id`;
    const [[count]] = await this.pool.execute(`SELECT COUNT(*) AS total FROM ${from} WHERE e.kind=?${where}`, args);
    // LIMIT numbers come from bounded integers in the route, never user SQL.
    const [rows] = await this.pool.execute(`SELECT e.id FROM ${from} WHERE e.kind=?${where} ORDER BY e.display_order,e.id LIMIT ${limit} OFFSET ${(page - 1) * limit}`, args);
    const items = await Promise.all(rows.map(r => this.draft(this.pool, kind, r.id)));
    return { items, total: count.total, page, limit };
  }
  async portfolio(preview = false) {
    if (!preview) {
      const [rows] = await this.pool.execute('SELECT e.kind, e.id, e.published_at, e.published_updated_at, r.document FROM content_entries e JOIN content_revisions r ON r.id=e.published_revision_id ORDER BY e.display_order,e.id');
      const data = Object.fromEntries(kinds.map(k => [k, ['profile','settings'].includes(k) ? null : []]));
      for (const row of rows) {
        const doc = { ...decode(row.document), id: row.id, published_at: row.published_at,published_updated_at: row.published_updated_at };
        if (['profile','settings'].includes(row.kind)) data[row.kind] = doc; else data[row.kind].push(doc);
      }
      // Draft display_order does not affect the live order until explicitly published.
      for (const k of kinds) if (Array.isArray(data[k])) data[k].sort((a,b) => a.display_order-b.display_order || a.id-b.id);
      return data;
    }
    const data = {};
    for (const kind of kinds) {
      const [rows] = await this.pool.execute('SELECT id FROM content_entries WHERE kind=? ORDER BY display_order,id', [kind]);
      const docs = await Promise.all(rows.map(r => this.draft(this.pool, kind, r.id)));
      data[kind] = ['profile','settings'].includes(kind) ? docs[0] ?? null : docs;
    }
    return data;
  }
  async portfolioSummary(preview = false) {
    const data = await this.portfolio(preview);
    return {
      ...data,
      projects: data.projects.map(project => {
        const { description,challenge: _challenge,solution: _solution,outcomes: _outcomes,...card } = project;
        return { ...card,summary: excerpt(project.summary || description,280) };
      }),
      blog: data.blog.map(post => {
        const { body,...card } = post;
        const words = String(body ?? '').match(/\S+/g)?.length ?? 0;
        return { ...card,excerpt: excerpt(post.excerpt || body,240),reading_minutes: Math.max(1,Math.ceil(words/200)) };
      })
    };
  }
  async project(slug) {
    const [[row]] = await this.pool.execute("SELECT e.id,e.published_at,e.published_updated_at,r.document FROM content_entries e JOIN content_revisions r ON r.id=e.published_revision_id WHERE e.kind='projects' AND e.published_slug=?",[slug]);
    // Preserve exact slug matching even on case-insensitive database collations.
    if (!row || decode(row.document).slug !== slug) fail(404,'Project not found');
    return { ...decode(row.document),id: row.id,published_at: row.published_at,published_updated_at: row.published_updated_at };
  }
  async post(slug) {
    const [[row]] = await this.pool.execute("SELECT e.id,e.published_at,e.published_updated_at,r.document FROM content_entries e JOIN content_revisions r ON r.id=e.published_revision_id WHERE e.kind='blog' AND e.published_slug=?",[slug]);
    if (!row || decode(row.document).slug !== slug) fail(404,'Article not found');
    return { ...decode(row.document),id: row.id,published_at: row.published_at,published_updated_at: row.published_updated_at };
  }
  async assertMedia(db, kind, doc) {
    for (const id of mediaIds(doc)) {
      const [[m]] = await db.execute('SELECT mime_type FROM media WHERE id=?', [id]);
      if (!m) fail(422, `Media ${id} does not exist`);
      if (m.mime_type === 'application/pdf' && !(kind === 'profile' && doc.resume_id === id && doc.photo_id !== id)) fail(422, 'Only Resume documents may use PDF media');
    }
  }
  async writeFields(db, kind, id, doc, create) {
    const def = definitions[kind]; const keys = Object.keys(def.fields);
    if (create) await db.execute(`INSERT INTO ${def.table} (entry_id,${keys.join(',')}) VALUES (${['?', ...keys.map(() => '?')].join(',')})`, [id,...keys.map(k => doc[k])]);
    else await db.execute(`UPDATE ${def.table} SET ${keys.map(k => `${k}=?`).join(',')} WHERE entry_id=?`, [...keys.map(k => doc[k]),id]);
    if (kind === 'projects') {
      await db.execute('DELETE FROM project_technologies WHERE project_id=?', [id]);
      await db.execute('DELETE FROM project_gallery WHERE project_id=?', [id]);
      for (const [i,t] of doc.technologies.entries()) await db.execute('INSERT INTO project_technologies (project_id,name,position) VALUES (?,?,?)',[id,t,i]);
      for (const [i,m] of doc.gallery.entries()) await db.execute('INSERT INTO project_gallery (project_id,media_id,position) VALUES (?,?,?)',[id,m,i]);
    }
  }
  async revision(db, id, doc, adminId) {
    const { version: _v, ...snapshot } = doc;
    const [r] = await db.execute('INSERT INTO content_revisions (entry_id,document,created_by) VALUES (?,?,?)',[id,JSON.stringify(snapshot),adminId]);
    for (const mediaId of mediaIds(snapshot)) await db.execute('INSERT INTO revision_media (revision_id,media_id) VALUES (?,?)',[r.insertId,mediaId]);
    return r.insertId;
  }
  async audit(db, actor, id, action) { await db.execute('INSERT INTO audit_log (admin_id,entry_id,action) VALUES (?,?,?)',[actor,id,action]); }
  async lock(db, kind, id, version) {
    const [[entry]] = await db.execute('SELECT * FROM content_entries WHERE id=? AND kind=? FOR UPDATE', [id,kind]);
    if (!entry) fail(404, 'Content not found');
    if (!version || entry.version !== version) fail(409, 'This record changed. Reload before saving.');
    return entry;
  }
  async save(kind, input, actor, id = null) {
    const doc = parseContent(kind,input);
    const create = id === null;
    return transaction(this.pool, async db => {
      await this.assertMedia(db,kind,doc);
      if (id) {
        await this.lock(db,kind,id,doc.version);
        await db.execute('UPDATE content_entries SET slug=?,display_order=?,version=version+1 WHERE id=?',[doc.slug,doc.display_order,id]);
      } else {
        const [r] = await db.execute('INSERT INTO content_entries (kind,slug,display_order) VALUES (?,?,?)',[kind,doc.slug,doc.display_order]); id = r.insertId;
      }
      await this.writeFields(db,kind,id,doc,create);
      await this.revision(db,id,doc,actor);
      await this.audit(db,actor,id,input.version ? 'save_draft' : 'create');
      return this.draft(db,kind,id);
    });
  }
  async publish(kind,id,version,actor,publish) {
    return transaction(this.pool, async db => {
      await this.lock(db,kind,id,version);
      const [rows] = await db.execute('SELECT id,document FROM content_revisions WHERE entry_id=? ORDER BY id DESC LIMIT 1',[id]);
      const dates = publish ? ',published_at=COALESCE(published_at,UTC_TIMESTAMP(3)),published_updated_at=UTC_TIMESTAMP(3)' : '';
      await db.execute(`UPDATE content_entries SET published_revision_id=?,published_slug=?${dates},version=version+1 WHERE id=?`,[publish ? rows[0].id : null,publish ? decode(rows[0].document).slug : null,id]);
      await this.audit(db,actor,id,publish ? 'publish' : 'unpublish');
      return this.draft(db,kind,id);
    });
  }
  async remove(kind,id,version,actor) {
    return transaction(this.pool, async db => {
      await this.lock(db,kind,id,version);
      await db.execute('UPDATE content_entries SET published_revision_id=NULL WHERE id=?',[id]);
      await db.execute('DELETE FROM content_entries WHERE id=?',[id]);
      await this.audit(db,actor,id,'delete');
    });
  }
  async revisions(kind,id) {
    await this.draft(this.pool,kind,id);
    const [rows] = await this.pool.execute('SELECT id,document,created_at FROM content_revisions WHERE entry_id=? ORDER BY id DESC LIMIT 100',[id]);
    return rows.map(r => ({ ...r, document: decode(r.document) }));
  }
  async restore(kind,id,revisionId,version,actor) {
    // Save rechecks version under lock, including if another editor publishes between these reads.
    const [[r]] = await this.pool.execute('SELECT document FROM content_revisions WHERE id=? AND entry_id=?',[revisionId,id]);
    if (!r) fail(404,'Revision not found');
    return this.save(kind,{ ...decode(r.document), version },actor,id);
  }
  async stats() {
    const [rows] = await this.pool.execute('SELECT kind,COUNT(*) AS total,SUM(published_revision_id IS NOT NULL) AS published,SUM(published_revision_id IS NULL) AS draft FROM content_entries GROUP BY kind');
    return rows;
  }
}
