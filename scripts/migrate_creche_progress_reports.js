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
      CREATE TABLE IF NOT EXISTS creche_progress_reports (
        report_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        student_id INT NULL,
        admission_number VARCHAR(50) NULL,
        class_id INT NOT NULL,
        session_id INT NOT NULL,
        term_id INT NOT NULL,
        child_name VARCHAR(150) NOT NULL,
        age VARCHAR(50) NOT NULL,
        oral_speech_work VARCHAR(1000) NOT NULL,
        independence VARCHAR(1000) NOT NULL,
        control_of_movement VARCHAR(1000) NOT NULL,
        oral_number_work VARCHAR(1000) NOT NULL,
        responsibility VARCHAR(1000) NOT NULL,
        sociability VARCHAR(1000) NOT NULL,
        nursery_rhymes VARCHAR(1000) NOT NULL,
        singing VARCHAR(1000) NOT NULL,
        games VARCHAR(1000) NOT NULL,
        teacher_remarks VARCHAR(2000) NOT NULL,
        conduct VARCHAR(500) NOT NULL,
        school_closes VARCHAR(60) NOT NULL,
        school_reopens VARCHAR(60) NOT NULL,
        next_term_fee DECIMAL(10,2) NOT NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(report_id),
        UNIQUE KEY uq_creche_report_student_period(student_id,session_id,term_id),
        KEY idx_creche_reports_class_period(class_id,session_id,term_id),
        KEY idx_creche_reports_created(created_at),
        KEY idx_creche_reports_admission_period(admission_number,session_id,term_id),
        CONSTRAINT fk_creche_report_student FOREIGN KEY(student_id) REFERENCES students(student_id) ON DELETE RESTRICT,
        CONSTRAINT fk_creche_report_class FOREIGN KEY(class_id) REFERENCES classes(class_id) ON DELETE RESTRICT,
        CONSTRAINT fk_creche_report_session FOREIGN KEY(session_id) REFERENCES sessions(session_id) ON DELETE RESTRICT,
        CONSTRAINT fk_creche_report_term FOREIGN KEY(term_id) REFERENCES terms(term_id) ON DELETE RESTRICT
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    // Upgrade installations where the original Creche report table already exists.
    const [columns] = await db.query(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='creche_progress_reports'`
    );
    const columnNames = new Set(columns.map((column) => column.COLUMN_NAME));
    if (!columnNames.has("student_id")) {
      await db.query("ALTER TABLE creche_progress_reports ADD COLUMN student_id INT NULL AFTER report_id");
    }
    if (!columnNames.has("admission_number")) {
      await db.query("ALTER TABLE creche_progress_reports ADD COLUMN admission_number VARCHAR(50) NULL AFTER student_id");
    }

    const [indexes] = await db.query(
      `SELECT DISTINCT INDEX_NAME FROM information_schema.STATISTICS
       WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='creche_progress_reports'`
    );
    const indexNames = new Set(indexes.map((index) => index.INDEX_NAME));
    if (!indexNames.has("uq_creche_report_student_period")) {
      await db.query("ALTER TABLE creche_progress_reports ADD UNIQUE KEY uq_creche_report_student_period(student_id,session_id,term_id)");
    }
    if (!indexNames.has("idx_creche_reports_admission_period")) {
      await db.query("ALTER TABLE creche_progress_reports ADD KEY idx_creche_reports_admission_period(admission_number,session_id,term_id)");
    }

    const [constraints] = await db.query(
      `SELECT CONSTRAINT_NAME FROM information_schema.REFERENTIAL_CONSTRAINTS
       WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='creche_progress_reports'`
    );
    if (!constraints.some((constraint) => constraint.CONSTRAINT_NAME === "fk_creche_report_student")) {
      await db.query(
        "ALTER TABLE creche_progress_reports ADD CONSTRAINT fk_creche_report_student FOREIGN KEY(student_id) REFERENCES students(student_id) ON DELETE RESTRICT"
      );
    }
    console.log("Creche progress report table is ready.");
  } finally {
    await db.end();
  }
}

main().catch((error) => {
  console.error("Creche progress report migration failed:", error.message);
  process.exitCode = 1;
});
