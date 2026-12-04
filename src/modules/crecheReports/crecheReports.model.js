const db = require("../../config/dbConnection");

const fail = (status, code, message) => Object.assign(new Error(message), { status, code });

async function createCrecheReport(report) {
  return db.withTransaction(async (conn) => {
    const [students] = await conn.query(
      `SELECT student_id,admission_number,class_id FROM students
       WHERE UPPER(admission_number)=UPPER(?) LIMIT 2 FOR UPDATE`,
      [report.admissionNumber]
    );
    if (students.length !== 1) throw fail(404, "STUDENT_NOT_FOUND", "No active student matches that admission number.");
    const student = students[0];
    if (Number(student.class_id) !== Number(report.classId)) {
      throw fail(422, "STUDENT_CLASS_MISMATCH", "The selected class does not match the student's current class.");
    }

    const [classes] = await conn.query("SELECT class_id FROM classes WHERE class_id=? LIMIT 1", [report.classId]);
    if (!classes.length) throw fail(422, "INVALID_CLASS", "The selected class does not exist.");

    const [sessions] = await conn.query("SELECT session_id FROM sessions WHERE session_id=? LIMIT 1", [report.sessionId]);
    if (!sessions.length) throw fail(422, "INVALID_SESSION", "The selected or active session does not exist.");

    const [terms] = await conn.query("SELECT term_id FROM terms WHERE term_id=? LIMIT 1", [report.termId]);
    if (!terms.length) throw fail(422, "INVALID_TERM", "The selected term does not exist.");

    const [result] = await conn.query(
      `INSERT INTO creche_progress_reports
        (student_id,admission_number,class_id,session_id,term_id,child_name,age,oral_speech_work,independence,
         control_of_movement,oral_number_work,responsibility,sociability,nursery_rhymes,
         singing,games,teacher_remarks,conduct,school_closes,school_reopens,next_term_fee)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE
         admission_number=VALUES(admission_number),class_id=VALUES(class_id),child_name=VALUES(child_name),
         age=VALUES(age),oral_speech_work=VALUES(oral_speech_work),independence=VALUES(independence),
         control_of_movement=VALUES(control_of_movement),oral_number_work=VALUES(oral_number_work),
         responsibility=VALUES(responsibility),sociability=VALUES(sociability),nursery_rhymes=VALUES(nursery_rhymes),
         singing=VALUES(singing),games=VALUES(games),teacher_remarks=VALUES(teacher_remarks),conduct=VALUES(conduct),
         school_closes=VALUES(school_closes),school_reopens=VALUES(school_reopens),next_term_fee=VALUES(next_term_fee)`,
      [
        student.student_id,
        student.admission_number,
        report.classId,
        report.sessionId,
        report.termId,
        report.childName,
        report.age,
        report.oralSpeechWork,
        report.independence,
        report.controlOfMovement,
        report.oralNumberWork,
        report.responsibility,
        report.sociability,
        report.nurseryRhymes,
        report.singing,
        report.games,
        report.teacherRemarks,
        report.conduct,
        report.schoolCloses,
        report.schoolReopens,
        report.nextTermFee,
      ]
    );
    let reportId = Number(result.insertId);
    if (!reportId) {
      const [existing] = await conn.query(
        "SELECT report_id FROM creche_progress_reports WHERE student_id=? AND session_id=? AND term_id=? LIMIT 1",
        [student.student_id, report.sessionId, report.termId]
      );
      reportId = Number(existing[0]?.report_id);
    }
    return { reportId };
  });
}

async function getCrecheReportForPin(studentId, sessionId, termId) {
  const [rows] = await db.query(
    `SELECT cr.report_id,cr.age,cr.oral_speech_work,cr.independence,cr.control_of_movement,
            cr.oral_number_work,cr.responsibility,cr.sociability,cr.nursery_rhymes,cr.singing,
            cr.games,cr.teacher_remarks,cr.conduct,cr.school_closes,cr.school_reopens,cr.next_term_fee,
            st.admission_number,st.first_name,st.middle_name,st.last_name,
            se.session_name,te.term_name
     FROM creche_progress_reports cr
     JOIN students st ON st.student_id=cr.student_id
     JOIN sessions se ON se.session_id=cr.session_id
     JOIN terms te ON te.term_id=cr.term_id
     WHERE cr.student_id=? AND cr.session_id=? AND cr.term_id=? LIMIT 1`,
    [studentId, sessionId, termId]
  );
  if (!rows.length) return null;
  const row = rows[0];
  const fullName = [row.first_name, row.middle_name, row.last_name].filter(Boolean).join(" ");
  return {
    student: { admissionNumber: row.admission_number, fullName },
    sessionName: row.session_name,
    termName: row.term_name,
    crecheReport: {
      age: row.age,
      oralSpeechWork: row.oral_speech_work,
      independence: row.independence,
      controlOfMovement: row.control_of_movement,
      oralNumberWork: row.oral_number_work,
      responsibility: row.responsibility,
      sociability: row.sociability,
      nurseryRhymes: row.nursery_rhymes,
      singing: row.singing,
      games: row.games,
      teacherRemarks: row.teacher_remarks,
      conduct: row.conduct,
      schoolCloses: row.school_closes,
      schoolReopens: row.school_reopens,
      nextTermFee: `\u20A6${Number(row.next_term_fee).toLocaleString("en-NG", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`,
    },
  };
}

module.exports = { createCrecheReport, getCrecheReportForPin, fail };
