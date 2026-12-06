import pino from 'pino';
import { parseConfig } from './config/env.js';
import { createPool } from './db/pool.js';
import { createApp } from './app.js';
const logger = pino({ redact: { paths: ['password','token','csrf','cookie','authorization','headers.cookie','headers.authorization','body'],remove: true } });
let config;
try { config = parseConfig(process.env); } catch { logger.fatal('Invalid environment configuration. Check .env.example.'); process.exit(1); }
const pool = createPool(config);
const app = createApp({ pool,config,logger });
const server = app.listen(config.PORT,() => logger.info({ port: config.PORT },'Portfolio API listening'));
server.requestTimeout = 30000; server.headersTimeout = 15000;
const cleanup = setInterval(async () => {
  try { await pool.query('DELETE FROM sessions WHERE expires_at<UTC_TIMESTAMP()'); await pool.query('DELETE FROM login_attempts WHERE window_started<UTC_TIMESTAMP()-INTERVAL 1 DAY'); }
  catch { logger.warn('Scheduled session cleanup failed'); }
},3600000); cleanup.unref();
for (const signal of ['SIGTERM','SIGINT']) process.on(signal,() => { clearInterval(cleanup); server.close(async () => { await pool.end(); process.exit(0); }); setTimeout(() => process.exit(1),10000).unref(); });
