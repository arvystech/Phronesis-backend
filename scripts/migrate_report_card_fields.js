require("dotenv").config();
const mysql = require("mysql2/promise");

async function main() {
  const db = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASS,
    database: process.env.DB_NAME,
  });
  try {
    const additions = [
      ["administrator_remark", "ALTER TABLE student_results ADD COLUMN administrator_remark VARCHAR(500) NULL AFTER teacher_comment"],
      ["promotion_decision", "ALTER TABLE student_results ADD COLUMN promotion_decision VARCHAR(50) NULL AFTER administrator_remark"],
      ["next_term_fee", "ALTER TABLE student_results ADD COLUMN next_term_fee DECIMAL(10,2) NULL AFTER promotion_decision"],
    ];
    for (const [column, alterSql] of additions) {
      const [rows] = await db.query(
        "SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='student_results' AND COLUMN_NAME=?",
        [column]
      );
      if (!rows.length) await db.query(alterSql);
    }
    console.log("Report card fields are ready.");
  } finally {
    await db.end();
  }
}

main().catch((error) => {
  console.error("Report card migration failed:", error.message);
  process.exitCode = 1;
});
