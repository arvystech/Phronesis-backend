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
    await db.query(`
      CREATE TABLE IF NOT EXISTS result_checker_pins (
        pin_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        pin_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        pin_value VARCHAR(64) NULL,
        pin_encrypted TEXT NULL,
        status ENUM('unused','used','revoked') NOT NULL DEFAULT 'unused',
        session_id INT NULL,
        term_id INT NULL,
        student_id INT NULL,
        admission_number VARCHAR(50) NULL,
        created_by BIGINT UNSIGNED NULL,
        revoked_by BIGINT UNSIGNED NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        used_at DATETIME NULL,
        revoked_at DATETIME NULL,
        PRIMARY KEY(pin_id),
        UNIQUE KEY uq_result_checker_pin_hash(pin_hash),
        KEY idx_result_checker_period_status(session_id,term_id,status),
        KEY idx_result_checker_student_period(student_id,session_id,term_id),
        CONSTRAINT fk_result_checker_session FOREIGN KEY(session_id) REFERENCES sessions(session_id) ON DELETE SET NULL,
        CONSTRAINT fk_result_checker_term FOREIGN KEY(term_id) REFERENCES terms(term_id) ON DELETE SET NULL,
        CONSTRAINT fk_result_checker_student FOREIGN KEY(student_id) REFERENCES students(student_id) ON DELETE SET NULL,
        CONSTRAINT fk_result_checker_created_by FOREIGN KEY(created_by) REFERENCES admin(admin_id) ON DELETE SET NULL,
        CONSTRAINT fk_result_checker_revoked_by FOREIGN KEY(revoked_by) REFERENCES admin(admin_id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    const [plainPinColumns] = await db.query(`
      SELECT COLUMN_NAME
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'result_checker_pins'
        AND COLUMN_NAME = 'pin_value'
    `);
    if (!plainPinColumns.length) {
      await db.query("ALTER TABLE result_checker_pins ADD COLUMN pin_value VARCHAR(64) NULL AFTER pin_hash");
    }
    const [encryptedPinColumns] = await db.query(`
      SELECT COLUMN_NAME
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'result_checker_pins'
        AND COLUMN_NAME = 'pin_encrypted'
    `);
    if (!encryptedPinColumns.length) {
      await db.query("ALTER TABLE result_checker_pins ADD COLUMN pin_encrypted TEXT NULL AFTER pin_value");
    }
    // Upgrade databases where this table was created before anonymous PIN
    // generation was enabled. MySQL foreign keys allow NULL values.
    const [creatorColumns] = await db.query(`
      SELECT IS_NULLABLE
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'result_checker_pins'
        AND COLUMN_NAME = 'created_by'
    `);
    if (creatorColumns[0]?.IS_NULLABLE === "NO") {
      await db.query("ALTER TABLE result_checker_pins MODIFY COLUMN created_by BIGINT UNSIGNED NULL");
    }
    console.log("Result checker PIN table is ready.");
  } finally {
    await db.end();
  }
}

main().catch((error) => {
  console.error("Result checker PIN migration failed:", error.message);
  process.exitCode = 1;
});
