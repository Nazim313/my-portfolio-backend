import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { transaction } from '../db/pool.js';
import { fail } from '../utils/errors.js';
export const hashToken = token => crypto.createHash('sha256').update(token).digest('hex');
export class AuthService {
  constructor(pool, config) { this.pool = pool; this.config = config; }
  csrf(token) { return crypto.createHmac('sha256',this.config.SESSION_SECRET).update(token).digest('hex'); }
  async session(token) {
    if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
    const [[row]] = await this.pool.execute('SELECT a.id,a.email FROM sessions s JOIN administrators a ON a.id=s.admin_id WHERE s.token_hash=? AND s.expires_at>UTC_TIMESTAMP(3)',[hashToken(token)]);
    return row ?? null;
  }
  async login(email,password,ip) {
    // Persistent account and IP throttles survive worker restarts and multiple cPanel processes.
    const keys = [hashToken(`account:${email}`),hashToken(`ip:${ip}`)];
    for (const key of keys) {
      await this.pool.execute('INSERT INTO login_attempts (attempt_key) VALUES (?) ON DUPLICATE KEY UPDATE attempts=IF(window_started<UTC_TIMESTAMP()-INTERVAL 15 MINUTE,1,attempts+1),window_started=IF(window_started<UTC_TIMESTAMP()-INTERVAL 15 MINUTE,UTC_TIMESTAMP(3),window_started)',[key]);
      const [[row]] = await this.pool.execute('SELECT attempts FROM login_attempts WHERE attempt_key=?',[key]);
      if (row.attempts > 10) fail(429,'Too many login attempts. Try again in 15 minutes.');
    }
    const [[admin]] = await this.pool.execute('SELECT id,email,password_hash FROM administrators WHERE email=?',[email]);
    // Valid bcrypt hash is used even for missing users to reduce account timing differences.
    const valid = await bcrypt.compare(password,admin?.password_hash ?? '$2b$12$C6UzMDM.H6dfI/f/IKcEe.5zO7fSfuTT9U1Y4H8f2x8lQ5JXnV3yS');
    if (!admin || !valid) fail(401,'Email or password is incorrect');
    const token = crypto.randomBytes(32).toString('hex');
    const expires = new Date(Date.now()+this.config.SESSION_HOURS*3600000);
    await transaction(this.pool,async db => {
      const [[locked]] = await db.execute('SELECT password_hash FROM administrators WHERE id=? FOR UPDATE',[admin.id]);
      if (!locked || locked.password_hash !== admin.password_hash) fail(401,'Email or password is incorrect');
      await db.execute('INSERT INTO sessions (token_hash,admin_id,expires_at) VALUES (?,?,?)',[hashToken(token),admin.id,expires]);
    });
    await this.pool.execute('DELETE FROM login_attempts WHERE attempt_key=?',[keys[0]]);
    return { token, user: { id: admin.id, email: admin.email }, csrf: this.csrf(token) };
  }
  async logout(token) { if (typeof token === 'string') await this.pool.execute('DELETE FROM sessions WHERE token_hash=?',[hashToken(token)]); }
  async changePassword(adminId,currentPassword,newPassword) {
    const [[admin]] = await this.pool.execute('SELECT password_hash FROM administrators WHERE id=?',[adminId]);
    if (!admin || !await bcrypt.compare(currentPassword,admin.password_hash)) fail(422,'Current password is incorrect');
    const newHash = await bcrypt.hash(newPassword,12);
    await transaction(this.pool,async db => {
      const [[locked]] = await db.execute('SELECT password_hash FROM administrators WHERE id=? FOR UPDATE',[adminId]);
      if (locked.password_hash !== admin.password_hash) fail(409,'Password was changed. Sign in again.');
      await db.execute('UPDATE administrators SET password_hash=? WHERE id=?',[newHash,adminId]);
      await db.execute('DELETE FROM sessions WHERE admin_id=?',[adminId]);
      await db.execute("INSERT INTO audit_log (admin_id,action) VALUES (?,'change_password')",[adminId]);
    });
  }
}
