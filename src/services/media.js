import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs/promises';
import { fileTypeFromBuffer } from 'file-type';
import sharp from 'sharp';
import { transaction } from '../db/pool.js';
import { fail } from '../utils/errors.js';
export async function validateUpload(buffer) {
  if (!buffer?.length || buffer.length > 8*1024*1024) fail(422,'Choose a file up to 8 MB');
  const type = await fileTypeFromBuffer(buffer);
  if (!type || !['image/jpeg','image/png','image/webp','application/pdf'].includes(type.mime)) fail(422,'Only JPEG, PNG, WebP and PDF files are allowed');
  if (type.mime === 'application/pdf') {
    // PDFs are always served as attachments, never embedded as active content.
    if (!buffer.subarray(-2048).toString('latin1').includes('%%EOF')) fail(422,'Invalid PDF document');
    return { buffer, mime: type.mime, ext: 'pdf' };
  }
  try {
    // Decode and re-encode to discard embedded payloads, metadata and animation.
    const clean = await sharp(buffer,{ limitInputPixels: 40000000, failOn: 'warning' }).rotate().resize({ width: 2400,height: 2400,fit: 'inside',withoutEnlargement: true }).webp({ quality: 85 }).toBuffer();
    return { buffer: clean, mime: 'image/webp', ext: 'webp' };
  } catch { fail(422,'Image cannot be decoded or is too large'); }
}
export class MediaService {
  constructor(pool,config) { this.pool = pool; this.storage = config.storage; }
  async upload(file,actor) {
    const clean = await validateUpload(file?.buffer);
    await fs.mkdir(this.storage,{ recursive: true,mode: 0o700 });
    const filename = `${crypto.randomUUID()}.${clean.ext}`;
    const target = path.join(this.storage,filename);
    await fs.writeFile(target,clean.buffer,{ flag: 'wx',mode: 0o600 });
    try {
      const [r] = await this.pool.execute('INSERT INTO media (filename,original_name,mime_type,size_bytes,created_by) VALUES (?,?,?,?,?)',[filename,path.basename(file.originalname).slice(0,255),clean.mime,clean.buffer.length,actor]);
      return { id: r.insertId, mime_type: clean.mime, size_bytes: clean.buffer.length };
    } catch (e) { await fs.unlink(target).catch(() => {}); throw e; }
  }
  async list(page = 1) {
    const [items] = await this.pool.execute(`SELECT id,original_name,mime_type,size_bytes,created_at FROM media ORDER BY id DESC LIMIT 40 OFFSET ${(page-1)*40}`);
    const [[{ total }]] = await this.pool.execute('SELECT COUNT(*) AS total FROM media');
    return { items,total,page,limit: 40 };
  }
  async get(id,authenticated) {
    const [[m]] = await this.pool.execute('SELECT * FROM media WHERE id=?',[id]);
    if (!m) fail(404,'Media not found');
    if (!authenticated) {
      const [[allowed]] = await this.pool.execute('SELECT 1 AS ok FROM revision_media rm JOIN content_entries e ON e.published_revision_id=rm.revision_id WHERE rm.media_id=? LIMIT 1',[id]);
      if (!allowed) fail(404,'Media not found');
    }
    if (!/^[a-f0-9-]+\.(webp|pdf)$/.test(m.filename)) fail(404,'Media not found');
    return { ...m,path: path.join(this.storage,m.filename) };
  }
  async remove(id,actor) {
    const filename = await transaction(this.pool,async db => {
      const [[m]] = await db.execute('SELECT filename FROM media WHERE id=? FOR UPDATE',[id]);
      if (!m) fail(404,'Media not found');
      // All retained revisions count as references, making rollback reliable.
      const [[ref]] = await db.execute('SELECT 1 AS ok FROM revision_media WHERE media_id=? LIMIT 1',[id]);
      if (ref) fail(409,'Media is referenced by content or revision history');
      await db.execute('DELETE FROM media WHERE id=?',[id]);
      await db.execute("INSERT INTO audit_log (admin_id,action) VALUES (?,'delete_media')",[actor]);
      return m.filename;
    });
    if (/^[a-f0-9-]+\.(webp|pdf)$/.test(filename)) await fs.unlink(path.join(this.storage,filename)).catch(e => { if (e.code !== 'ENOENT') throw e; });
  }
}
