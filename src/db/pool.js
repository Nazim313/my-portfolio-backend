import mysql from 'mysql2/promise';
export function createPool(config) {
  const pool = mysql.createPool({ host: config.DB_HOST, port: config.DB_PORT, user: config.DB_USER,
    password: config.DB_PASSWORD, database: config.DB_NAME, socketPath: config.DB_SOCKET, connectionLimit: config.DB_POOL_SIZE,
    waitForConnections: true, queueLimit: 50, timezone: 'Z', dateStrings: true,
    charset: 'utf8mb4', multipleStatements: false, supportBigNumbers: true });
  // mysql2's timezone option handles JS conversion; set the SQL session too so
  // DEFAULT CURRENT_TIMESTAMP and ON UPDATE timestamps are consistently UTC.
  pool.on('connection',connection => {
    connection.query("SET time_zone='+00:00'",err => { if (err) connection.destroy(); });
  });
  return pool;
}
export async function transaction(pool, work) {
  const db = await pool.getConnection();
  try { await db.beginTransaction(); const result = await work(db); await db.commit(); return result; }
  catch (err) { await db.rollback(); throw err; }
  finally { db.release(); }
}
