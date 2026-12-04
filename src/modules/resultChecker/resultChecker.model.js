const crypto = require("crypto");
const db = require("../../config/dbConnection");
const resultsModel = require("../results/results.model");
const crecheReportsModel = require("../crecheReports/crecheReports.model");

function decryptLegacyPin(encrypted) {
  const encodedKey = process.env.RESULT_CHECKER_PIN_ENCRYPTION_KEY?.trim();
  if (!encodedKey) return null;
  const key = Buffer.from(encodedKey, "base64");
  if (key.length !== 32 || key.toString("base64") !== encodedKey) {
    throw new Error("RESULT_CHECKER_PIN_ENCRYPTION_KEY must be a base64-encoded 32-byte key to read older PINs.");
  }
  const [ivPart, tagPart, ciphertextPart] = String(encrypted).split(".");
  const iv = Buffer.from(ivPart || "", "base64");
  const tag = Buffer.from(tagPart || "", "base64");
  const ciphertext = Buffer.from(ciphertextPart || "", "base64");
  if (iv.length !== 12 || tag.length !== 16 || !ciphertext.length) {
    throw new Error("Stored encrypted result checker PIN is invalid.");
  }
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

function pinHash(pin) {
  return crypto.createHash("sha256").update(`phronesis-result-checker-v1:${pin.toUpperCase()}`).digest("hex");
}

function newPin() {
  // 12 Crockford-style Base32 characters provide 60 random bits while
  // avoiding characters that are easy to confuse when reading a PIN aloud.
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const random = crypto.randomBytes(12);
  const code = Array.from(random, (byte) => alphabet[byte & 31]).join("");
  return `PSS-${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8, 12)}`;
}

const fail = (status, code, message) => Object.assign(new Error(message), { status, code });

async function createPins({ quantity, adminId }) {
  return db.withTransaction(async (conn) => {
    const pins = [];
    for (let index = 0; index < quantity; index++) {
      let pin;
      let result;
      do {
        pin = newPin();
        try {
          [result] = await conn.query(
            "INSERT INTO result_checker_pins(pin_hash,pin_value,status,created_by) VALUES(?,?,'unused',?)",
            [pinHash(pin), pin, adminId]
          );
        } catch (error) {
          if (error.code !== "ER_DUP_ENTRY") throw error;
        }
      } while (!result);
      pins.push({ pin_id: result.insertId, pin });
    }
    return { pins };
  });
}

async function listPins(filters = {}) {
  const page = Math.max(1, Number.parseInt(filters.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(filters.limit, 10) || 50));
  const offset = (page - 1) * limit;
  const where = [];
  const params = [];
  if (filters.sessionId !== undefined && filters.sessionId !== "") {
    where.push("p.session_id=?");
    params.push(filters.sessionId);
  }
  if (filters.termId !== undefined && filters.termId !== "") {
    where.push("p.term_id=?");
    params.push(filters.termId);
  }
  if (["unused", "used", "revoked"].includes(filters.status)) {
    where.push("p.status=?");
    params.push(filters.status);
  }
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const [[count]] = await db.query(`SELECT COUNT(*) AS total FROM result_checker_pins p ${clause}`, params);
  const [rows] = await db.query(
    `SELECT p.pin_id,p.pin_value,p.pin_encrypted,p.status,p.session_id,s.session_name,p.term_id,t.term_name,
            p.admission_number,p.created_at,p.used_at,p.revoked_at
     FROM result_checker_pins p
     LEFT JOIN sessions s ON s.session_id=p.session_id
     LEFT JOIN terms t ON t.term_id=p.term_id
     ${clause}
     ORDER BY p.pin_id DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
  const pins = rows.map(({ pin_value: pinValue, pin_encrypted: encrypted, ...record }) => {
    const pin = pinValue || (encrypted ? decryptLegacyPin(encrypted) : null);
    return {
      ...record,
      pin: pin || null,
      pinAvailable: Boolean(pin),
    };
  });
  return { pins, pagination: { page, limit, total: Number(count.total), totalPages: Math.ceil(Number(count.total) / limit) } };
}

async function getPeriods() {
  const [sessions, terms, activePeriod] = await Promise.all([
    resultsModel.listAcademicSessions(),
    resultsModel.listAcademicTerms(),
    resultsModel.getActivePeriod(),
  ]);
  return { sessions, terms, activePeriod };
}

async function revokePin(pinId) {
  return db.withTransaction(async (conn) => {
    const [rows] = await conn.query("SELECT pin_id,status FROM result_checker_pins WHERE pin_id=? FOR UPDATE", [pinId]);
    if (!rows.length) throw fail(404, "PIN_NOT_FOUND", "Result checker PIN not found.");
    if (rows[0].status === "unused") throw fail(409, "PIN_ALREADY_UNUSED", "This PIN is already unused and available.");
    await conn.query(
      `UPDATE result_checker_pins
       SET status='unused',student_id=NULL,admission_number=NULL,session_id=NULL,term_id=NULL,
           used_at=NULL,revoked_by=NULL,revoked_at=NULL
       WHERE pin_id=?`,
      [pinId]
    );
    return {
      pin_id: Number(pinId),
      status: "unused",
      student_id: null,
      admission_number: null,
      session_id: null,
      term_id: null,
      used_at: null,
      revoked_at: null,
    };
  });
}

async function authorizePinForStudent(conn, checkerPin, canonicalAdmission, sessionId, termId) {
  if (checkerPin.status === "revoked") throw fail(410, "PIN_REVOKED", "This result checker PIN is no longer active.");
  const [students] = await conn.query(
    `SELECT student_id,admission_number,class_id FROM students
     WHERE UPPER(admission_number)=? LIMIT 2`,
    [canonicalAdmission]
  );
  if (students.length !== 1) throw fail(401, "INVALID_PIN", "The admission number or result checker PIN is invalid.");
  const student = students[0];

  if (checkerPin.status === "used"
      && (Number(checkerPin.student_id) !== Number(student.student_id)
        || checkerPin.admission_number?.toUpperCase() !== canonicalAdmission
        || Number(checkerPin.session_id) !== Number(sessionId)
        || Number(checkerPin.term_id) !== Number(termId))) {
    throw fail(409, "PIN_ALREADY_ASSIGNED", "This PIN is already assigned to a different student or academic period.");
  }

  const [resultRows] = await conn.query(
    `SELECT sr.result_id,sr.class_id,COUNT(rs.result_subject_id) AS scored_subject_count
     FROM student_results sr
     LEFT JOIN result_subjects rs ON rs.result_id=sr.result_id
     WHERE sr.student_id=? AND sr.session_id=? AND sr.term_id=?
     GROUP BY sr.result_id,sr.class_id LIMIT 1`,
    [student.student_id, sessionId, termId]
  );
  const hasAcademicResult = resultRows.length > 0 && Number(resultRows[0].scored_subject_count) > 0;
  let crecheRows = [];
  if (!hasAcademicResult) {
    [crecheRows] = await conn.query(
      `SELECT class_id FROM creche_progress_reports
       WHERE student_id=? AND session_id=? AND term_id=? LIMIT 1`,
      [student.student_id, sessionId, termId]
    );
  }
  if (!hasAcademicResult && !crecheRows.length) {
    throw fail(404, "RESULT_NOT_AVAILABLE", "No uploaded academic result or Creche report is available for this admission number and period.");
  }

  if (checkerPin.status === "unused") {
    await conn.query(
      `UPDATE result_checker_pins
       SET status='used',student_id=?,admission_number=?,session_id=?,term_id=?,used_at=NOW()
       WHERE pin_id=? AND status='unused'`,
      [student.student_id, student.admission_number, sessionId, termId, checkerPin.pin_id]
    );
  }
  return {
    studentId: Number(student.student_id),
    classId: Number(hasAcademicResult ? resultRows[0].class_id : crecheRows[0].class_id),
    sessionId: Number(sessionId),
    termId: Number(termId),
    admissionNumber: student.admission_number,
    pinId: Number(checkerPin.pin_id),
  };
}

async function checkPin({ admissionNumber, pin, sessionId, termId }) {
  const canonicalAdmission = admissionNumber.trim().toUpperCase();
  const [candidateRows] = await db.query(
    `SELECT pin_id,status,session_id,term_id,student_id,admission_number
     FROM result_checker_pins WHERE pin_hash=?`,
    [pinHash(pin)]
  );
  const candidate = candidateRows[0];
  if (!candidate) throw fail(401, "INVALID_PIN", "The admission number or result checker PIN is invalid.");
  if (candidate.status === "revoked") throw fail(410, "PIN_REVOKED", "This result checker PIN is no longer active.");

  let binding;
  if (candidate.status === "used") {
    // Rechecks do not take an exclusive lock on a PIN used by another
    // concurrent read. Only first use needs the binding transaction below.
    binding = await authorizePinForStudent(db, candidate, canonicalAdmission, sessionId, termId);
  } else {
    binding = await db.withTransaction(async (conn) => {
      const [pinRows] = await conn.query(
        `SELECT pin_id,status,session_id,term_id,student_id,admission_number
         FROM result_checker_pins WHERE pin_hash=? FOR UPDATE`,
        [pinHash(pin)]
      );
      const checkerPin = pinRows[0];
      if (!checkerPin) throw fail(401, "INVALID_PIN", "The admission number or result checker PIN is invalid.");
      return authorizePinForStudent(conn, checkerPin, canonicalAdmission, sessionId, termId);
    });
  }

  const [results, crecheResult] = await Promise.all([
    resultsModel.getStudentResultsForPin(binding.studentId, binding.sessionId, binding.termId),
    crecheReportsModel.getCrecheReportForPin(binding.studentId, binding.sessionId, binding.termId),
  ]);
  if (!results && !crecheResult) {
    throw fail(404, "RESULT_NOT_AVAILABLE", "No uploaded academic result or Creche report is available for this admission number and period.");
  }
  if (!results) {
    return {
      reportCard: {
        student: crecheResult.student,
        sessionId: binding.sessionId,
        sessionName: crecheResult.sessionName,
        termId: binding.termId,
        termName: crecheResult.termName,
        crecheReport: crecheResult.crecheReport,
      },
      pin: { pinId: binding.pinId, status: "used", admissionNumber: binding.admissionNumber, sessionId: binding.sessionId, termId: binding.termId },
    };
  }
  const { student, sessionName, termName, resumptionDate, summary, subjects } = results;
  const applicableSubjectCount = Number(summary?.applicable_subject_count
    ?? subjects.filter((subject) => !subject.notOffered).length);
  const totalStudents = Number(summary?.total_students || 0);
  const sum = (field) => Number(subjects
    .filter((subject) => subject.status === "scored")
    .reduce((total, subject) => total + Number(subject[field] || 0), 0).toFixed(2));
  const firstTestTotal = sum("firstTest");
  const secondTestTotal = sum("secondTest");
  const assessmentTotal = sum("assessment");
  const examinationTotal = sum("exam");
  const overallTotal = sum("total");
  const tenMarkMaximum = applicableSubjectCount * 10;
  const examinationMaximum = applicableSubjectCount * 70;
  const overallMaximum = applicableSubjectCount * 100;
  const profilePic = student.profile_pic && student.profile_pic !== "NULL" ? student.profile_pic : null;
  const reportCard = {
    student,
    fullName: [student.first_name, student.middle_name, student.last_name].filter(Boolean).join(" "),
    admissionNumber: student.admission_number,
    className: student.class_name,
    gender: student.gender,
    classTeacher: student.class_teacher_name || null,
    classSize: Number(student.class_size),
    noInClass: Number(student.class_size),
    position: summary?.class_position ?? null,
    classPosition: summary?.class_position ?? null,
    positionOutOf: totalStudents || null,
    sessionId,
    sessionName,
    termId,
    termName,
    resumptionDate,
    subjects,
    cumulativeReport: {
      applicableSubjectCount,
      firstTestTotal,
      firstTestMaximum: tenMarkMaximum,
      secondTestTotal,
      secondTestMaximum: tenMarkMaximum,
      assessmentTotal,
      assessmentMaximum: tenMarkMaximum,
      thirdTestTotal: assessmentTotal,
      examinationTotal,
      examinationMaximum,
      totalScore: overallTotal,
      overallTotal,
      overallMaximum,
      averagePercentage: summary?.average_score == null ? null : Number(summary.average_score),
    },
    teacherComment: summary?.teacher_comment ?? "",
    administratorRemark: student.administrator_remark || null,
    promotionDecision: student.promotion_decision || null,
    nextTermFee: student.next_term_fee == null ? null : Number(student.next_term_fee),
    passport: profilePic,
    profilePic,
    passportUrl: profilePic ? `/uploads/${profilePic}` : null,
  };
  if (crecheResult) reportCard.crecheReport = crecheResult.crecheReport;
  return { reportCard, pin: { pinId: binding.pinId, status: "used", admissionNumber: binding.admissionNumber, sessionId, termId } };
}

module.exports = { createPins, listPins, getPeriods, revokePin, checkPin, fail };
