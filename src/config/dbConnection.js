const mysql = require("mysql2/promise");

function boundedEnvInt(name, fallback, min, max) {
  const parsed = Number.parseInt(process.env[name], 10);
  return Number.isSafeInteger(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

const pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME,
  waitForConnections: true,
  // Tune these against the database server's max_connections and the number
  // of application instances. A bounded wait queue avoids unbounded growth
  // when traffic temporarily exceeds database capacity.
  connectionLimit: boundedEnvInt("DB_CONNECTION_LIMIT", 10, 1, 100),
  queueLimit: boundedEnvInt("DB_QUEUE_LIMIT", 1000, 1, 10000),
});

pool.getConnection()
  .then((conn) => {
    console.log("Database connection successful");
    conn.release();
  })
  .catch((err) => {
    console.error("Error connecting to database pool:", err.message);
  });
/**
 * Execute a unit of work inside a dedicated transaction.
 * Automatically handles acquiring a connection from the pool,
 * beginTransaction, commit on success, rollback on failure,
 * and releasing the connection back to the pool.
 *
 * @param {Function} callback - async (conn) => Promise<any>
 * @returns {Promise<any>}
 */
pool.withTransaction = async (callback) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    await conn.beginTransaction();
    transactionStarted = true;
    const result = await callback(conn);
    await conn.commit();
    transactionStarted = false;
    return result;
  } catch (error) {
    if (transactionStarted) {
      try { await conn.rollback(); }
      catch (rollbackError) { console.error("Database transaction rollback failed:", rollbackError.message); }
    }
    throw error;
  } finally {
    conn.release();
  }
};

module.exports = pool;

