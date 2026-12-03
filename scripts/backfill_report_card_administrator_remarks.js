require("dotenv").config();
const mysql = require("mysql2/promise");
const { administratorRemarks } = require("../src/modules/results/reportCardRemarks");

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
    const [[{ pendingCount }]] = await db.query(
      "SELECT COUNT(*) AS pendingCount FROM student_results WHERE administrator_remark IS NULL OR TRIM(administrator_remark)=''"
    );
    console.log(`${pendingCount} result record(s) in ${databaseName} need an administrator remark.`);
    if (!apply || Number(pendingCount) === 0) {
      console.log("Dry run only. Pass --apply to fill missing remarks; existing remarks are preserved.");
      return;
    }

    const cases = administratorRemarks.map((_, index) => `WHEN ${index} THEN ?`).join(" ");
    const sql = `UPDATE student_results
      SET administrator_remark=CASE MOD(result_id,${administratorRemarks.length}) ${cases} END
      WHERE administrator_remark IS NULL OR TRIM(administrator_remark)=''`;
    await db.beginTransaction();
    const [result] = await db.query(sql, administratorRemarks);
    await db.commit();
    console.log(`Added remarks to ${result.affectedRows} result record(s).`);
  } catch (error) {
    try { await db.rollback(); } catch {}
    throw error;
  } finally {
    await db.end();
  }
}

main().catch((error) => {
  console.error("Report card remark backfill failed:", error.message);
  process.exitCode = 1;
});
