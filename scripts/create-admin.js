import readline from 'node:readline/promises';
import { Writable } from 'node:stream';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { parseConfig } from '../src/config/env.js';
import { createPool } from '../src/db/pool.js';
const pool = createPool(parseConfig(process.env));
try {
  const [[{ total }]] = await pool.query('SELECT COUNT(*) AS total FROM administrators');
  if (total > 0) throw new Error('An administrator already exists. Use the dashboard to change its password.');
  if (!process.stdin.isTTY) throw new Error('Run interactively in a terminal; credentials must not be passed as arguments.');
  const rl = readline.createInterface({ input: process.stdin,output: process.stdout });
  const email = z.email().max(254).parse((await rl.question('Admin email: ')).trim().toLowerCase()); rl.close();
  const hidden = new Writable({ write(_chunk,_encoding,callback) { callback(); } });
  const secret = readline.createInterface({ input: process.stdin,output: hidden,terminal: true });
  process.stdout.write('Password (12–72 UTF-8 bytes; hidden): ');
  const password = await secret.question('');
  process.stdout.write('\nConfirm password (hidden): '); const confirm = await secret.question(''); secret.close(); process.stdout.write('\n');
  if (password.length < 12 || Buffer.byteLength(password) > 72 || password !== confirm) throw new Error('Passwords must match and contain 12–72 UTF-8 bytes.');
  const hash = await bcrypt.hash(password,12);
  await pool.execute('INSERT INTO administrators (email,password_hash) VALUES (?,?)',[email,hash]);
  console.log('Administrator created. No public registration endpoint exists.');
} finally { await pool.end(); }
