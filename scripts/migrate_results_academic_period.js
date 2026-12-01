require("dotenv").config();
const mysql = require("mysql2/promise");

const migrationKey = "results_2026_2027_first_term_backfill";

async function main() {
  const db = await mysql.createConnection({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASS,
    database: process.env.DB_NAME,
    multipleStatements: false,
  });

  try {
    await db.query(`
      CREATE TABLE IF NOT EXISTS app_migrations (
        migration_key VARCHAR(150) NOT NULL PRIMARY KEY,
        applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    const [applied] = await db.query("SELECT migration_key FROM app_migrations WHERE migration_key=?", [migrationKey]);
    if (applied.length) {
      console.log("Results period backfill was already applied.");
      return;
    }

    await db.beginTransaction();
    try {
      await db.query("INSERT INTO sessions(session_name) VALUES('2026/2027') ON DUPLICATE KEY UPDATE session_id=LAST_INSERT_ID(session_id)");
      const [[session]] = await db.query("SELECT session_id FROM sessions WHERE session_name='2026/2027' LIMIT 1");

      await db.query("INSERT INTO terms(term_name) VALUES('First Term') ON DUPLICATE KEY UPDATE term_id=LAST_INSERT_ID(term_id)");
      const [[term]] = await db.query("SELECT term_id FROM terms WHERE term_name='First Term' LIMIT 1");

      const [[collision]] = await db.query(
        `SELECT student_id,COUNT(*) row_count FROM student_results
         GROUP BY student_id HAVING COUNT(*)>1 LIMIT 1`
      );
      if (collision) {
        throw new Error(
          `Cannot backfill all results to one term: student_id ${collision.student_id} has ${collision.row_count} result summary rows. Resolve duplicate summaries before retrying; no result rows were changed.`
        );
      }

      await db.query("UPDATE student_results SET session_id=?,term_id=?", [session.session_id, term.term_id]);
      await db.query(
        `INSERT INTO results_active_period(setting_id,session_id,term_id)
         VALUES(1,?,?)
         ON DUPLICATE KEY UPDATE session_id=VALUES(session_id),term_id=VALUES(term_id)`,
        [session.session_id, term.term_id]
      );
      await db.query("INSERT INTO app_migrations(migration_key) VALUES(?)", [migrationKey]);
      await db.commit();
      console.log(`Existing uploaded results assigned to session ${session.session_id} (2026/2027), term ${term.term_id} (First Term).`);
    } catch (error) {
      await db.rollback();
      throw error;
    }
  } finally {
    await db.end();
  }
}

main().catch((error) => {
  console.error("Results academic period migration failed:", error.message);
  process.exitCode = 1;
});
