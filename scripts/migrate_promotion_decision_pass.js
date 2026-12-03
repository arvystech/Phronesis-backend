require("dotenv").config();
const mysql = require("mysql2/promise");

async function main() {
  const apply = process.argv.includes("--apply");
  if (process.env.NODE_ENV === "production" && apply && !process.argv.includes("--confirm-production")) {
    throw new Error("Refusing to update production results without --confirm-production.");
  }

  const db = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASS,
    database: process.env.DB_NAME,
  });
  try {
    const [[{ databaseName }]] = await db.query("SELECT DATABASE() AS databaseName");
    const [[{ resultCount }]] = await db.query("SELECT COUNT(*) AS resultCount FROM student_results");
    console.log(`Database ${databaseName}: ${resultCount} result record(s) will be set to PASS.`);
    if (!apply) {
      console.log("Dry run only. Pass --apply to update existing records and set PASS as the default for new records.");
      return;
    }

    const [columns] = await db.query(
      "SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='student_results' AND COLUMN_NAME='promotion_decision'"
    );
    if (!columns.length) {
      await db.query("ALTER TABLE student_results ADD COLUMN promotion_decision VARCHAR(50) NOT NULL DEFAULT 'PASS' AFTER administrator_remark");
    }

    await db.beginTransaction();
    const [updated] = await db.query("UPDATE student_results SET promotion_decision='PASS'");
    await db.commit();
    await db.query("ALTER TABLE student_results MODIFY COLUMN promotion_decision VARCHAR(50) NOT NULL DEFAULT 'PASS'");
    console.log(`Set ${updated.affectedRows} existing result record(s) to PASS; new records default to PASS.`);
  } catch (error) {
    try { await db.rollback(); } catch {}
    throw error;
  } finally {
    await db.end();
  }
}

main().catch((error) => {
  console.error("Promotion decision migration failed:", error.message);
  process.exitCode = 1;
});
