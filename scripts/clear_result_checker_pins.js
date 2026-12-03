require("dotenv").config();
const mysql = require("mysql2/promise");

async function main() {
  if (!process.argv.includes("--confirm-delete-all")) {
    throw new Error("Refusing to delete PINs without --confirm-delete-all.");
  }
  if (process.env.NODE_ENV === "production" && !process.argv.includes("--confirm-production")) {
    throw new Error("Refusing to delete production PINs without --confirm-production.");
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
    const [[{ pinCount }]] = await db.query("SELECT COUNT(*) AS pinCount FROM result_checker_pins");
    await db.beginTransaction();
    const [result] = await db.query("DELETE FROM result_checker_pins");
    await db.commit();
    console.log(`Deleted ${result.affectedRows} result checker PIN(s) from database ${databaseName}.`);
    if (Number(pinCount) !== result.affectedRows) {
      console.warn(`The table had ${pinCount} PIN(s) before deletion; concurrent changes may have occurred.`);
    }
  } catch (error) {
    try { await db.rollback(); } catch {}
    throw error;
  } finally {
    await db.end();
  }
}

main().catch((error) => {
  console.error("PIN cleanup failed:", error.message);
  process.exitCode = 1;
});
