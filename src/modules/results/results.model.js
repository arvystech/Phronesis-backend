const db = require("../../config/dbConnection");
const bcrypt = require("bcrypt");
const { remarkForResultId } = require("./reportCardRemarks");

const fail = (status, code, message) => Object.assign(new Error(message), { status, code });
const CLASS_AVERAGE_CACHE_MS = 10_000;
const classAverageCache = new Map();

async function getClassAverages(classId, sessionId, termId) {
  const key = `${classId}:${sessionId}:${termId}`;
  const cached = classAverageCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.promise;
  const promise = db.query(
    `SELECT rs.subject_id,AVG(rs.total_score) AS class_average
     FROM student_results sr
     JOIN result_subjects rs ON rs.result_id=sr.result_id
     LEFT JOIN result_subject_statuses rstat ON rstat.student_id=sr.student_id
       AND rstat.class_id=sr.class_id AND rstat.session_id=sr.session_id
       AND rstat.term_id=sr.term_id AND rstat.subject_id=rs.subject_id
     WHERE sr.class_id=? AND sr.session_id=? AND sr.term_id=? AND rstat.subject_id IS NULL
     GROUP BY rs.subject_id`,
    [classId, sessionId, termId]
  ).then(([rows]) => new Map(rows.map((row) => [Number(row.subject_id), Number(Number(row.class_average).toFixed(2))])));
  classAverageCache.set(key, { expiresAt: Date.now() + CLASS_AVERAGE_CACHE_MS, promise });
  if (classAverageCache.size > 1000) {
    for (const [cacheKey, entry] of classAverageCache) {
      if (entry.expiresAt <= Date.now() || classAverageCache.size > 1000) classAverageCache.delete(cacheKey);
      if (classAverageCache.size <= 800) break;
    }
  }
  try {
    return await promise;
  } catch (error) {
    if (classAverageCache.get(key)?.promise === promise) classAverageCache.delete(key);
    throw error;
  }
}

function invalidateClassAverages(classId, sessionId, termId) {
  classAverageCache.delete(`${classId}:${sessionId}:${termId}`);
}

async function listClasses() {
  const [rows] = await db.query("SELECT class_id,class_name FROM classes ORDER BY class_name");
  return rows;
}

async function listAcademicSessions() {
  const [rows] = await db.query("SELECT session_id,session_name FROM sessions ORDER BY session_id DESC");
  return rows;
}

async function listAcademicTerms() {
  const [rows] = await db.query("SELECT term_id,term_name FROM terms ORDER BY term_id");
  return rows;
}

async function createAcademicSession(name) {
  const sessionName = String(name || "").trim();
  if (!sessionName || sessionName.length > 50) throw fail(422, "INVALID_SESSION", "Session name is required and must be 50 characters or fewer.");
  try {
    const [result] = await db.query("INSERT INTO sessions(session_name) VALUES(?)", [sessionName]);
    return { session_id: result.insertId, session_name: sessionName };
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") throw fail(409, "SESSION_EXISTS", "That academic session already exists.");
    throw error;
  }
}

async function createAcademicTerm(name) {
  const termName = String(name || "").trim();
  if (!termName || termName.length > 50) throw fail(422, "INVALID_TERM", "Term name is required and must be 50 characters or fewer.");
  try {
    const [result] = await db.query("INSERT INTO terms(term_name) VALUES(?)", [termName]);
    return { term_id: result.insertId, term_name: termName };
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") throw fail(409, "TERM_EXISTS", "That term already exists.");
    throw error;
  }
}

async function getActivePeriod(conn = db) {
  const [rows] = await conn.query(
    `SELECT p.session_id,p.term_id,s.session_name,t.term_name
     FROM results_active_period p
     LEFT JOIN sessions s ON s.session_id=p.session_id
     LEFT JOIN terms t ON t.term_id=p.term_id
     WHERE p.setting_id=1`
  );
  return rows[0] || null;
}

async function getReportPeriod(sessionId, termId, conn = db) {
  const [rows] = await conn.query(
    `SELECT s.session_id,s.session_name,t.term_id,t.term_name,
            DATE_FORMAT(rps.resumption_date,'%Y-%m-%d') AS resumption_date
     FROM sessions s CROSS JOIN terms t
     LEFT JOIN results_period_settings rps ON rps.session_id=s.session_id AND rps.term_id=t.term_id
     WHERE s.session_id=? AND t.term_id=?`,
    [sessionId, termId]
  );
  return rows[0] || null;
}

async function getPeriodSettings(sessionId, termId) {
  const period = await getReportPeriod(sessionId, termId);
  if (!period) throw fail(404, "PERIOD_NOT_FOUND", "The selected academic session or term was not found.");
  return period;
}

async function setResumptionDate(sessionId, termId, resumptionDate, adminId) {
  const period = await getReportPeriod(sessionId, termId);
  if (!period) throw fail(404, "PERIOD_NOT_FOUND", "The selected academic session or term was not found.");
  await db.query(
    `INSERT INTO results_period_settings(session_id,term_id,resumption_date,updated_by)
     VALUES(?,?,?,?)
     ON DUPLICATE KEY UPDATE resumption_date=VALUES(resumption_date),updated_by=VALUES(updated_by)`,
    [sessionId, termId, resumptionDate, adminId]
  );
  return getReportPeriod(sessionId, termId);
}

async function loginClass(classId, password) {
  const [rows] = await db.query("SELECT class_id,class_name,password FROM classes WHERE class_id=?", [classId]);
  const klass = rows[0];
  if (!klass || !klass.password || !(await bcrypt.compare(password, klass.password))) return null;
  const period = await getActivePeriod();
  if (!period?.session_id || !period?.term_id) throw fail(503, "ACTIVE_PERIOD_NOT_CONFIGURED", "The active academic session and term have not been configured.");
  const [teacherRows] = await db.query(
    `SELECT st.id,st.first_name,st.last_name,st.email
     FROM classes c LEFT JOIN staff st ON st.id=c.class_teacher_id
     WHERE c.class_id=?`,
    [classId]
  );
  return { class: { classId: klass.class_id, className: klass.class_name }, teacher: teacherRows[0], period };
}

async function getTeacherContext(classId, sessionId, termId) {
  const [rows] = await db.query(
    `SELECT c.class_id,c.class_name,st.id AS teacher_id,st.first_name,st.last_name,st.email,
            s.session_id,s.session_name,t.term_id,t.term_name
     FROM classes c
     LEFT JOIN staff st ON st.id=c.class_teacher_id
     JOIN sessions s ON s.session_id=?
     JOIN terms t ON t.term_id=?
     WHERE c.class_id=?`,
    [sessionId, termId, classId]
  );
  return rows[0] || null;
}

async function listStudents(classId) {
  const [rows] = await db.query(
    `SELECT student_id,admission_number,first_name,middle_name,last_name,class_id,status,profile_pic
     FROM students WHERE class_id=? AND status<>'Deleted' ORDER BY last_name,first_name,student_id`,
    [classId]
  );
  return rows;
}

async function listClassSubjects(classId) {
  const [rows] = await db.query(
    `SELECT s.subject_id,s.subject_name,s.subject_code
     FROM subject_classes sc JOIN subjects s ON s.subject_id=sc.subject_id
     WHERE sc.class_id=? ORDER BY s.subject_name`,
    [classId]
  );
  return rows;
}

async function getClassStudent(classId, studentId, conn = db) {
  const [rows] = await conn.query(
    `SELECT st.student_id,st.admission_number,st.first_name,st.middle_name,st.last_name,
            st.class_id,st.status,st.profile_pic,c.class_name,
            (SELECT COUNT(*) FROM students enrolled WHERE enrolled.class_id=st.class_id) AS class_size
     FROM students st JOIN classes c ON c.class_id=st.class_id
     WHERE st.student_id=? AND st.class_id=? AND st.status<>'Deleted'`,
    [studentId, classId]
  );
  return rows[0] || null;
}

async function saveStudentPassport(classId, studentId, filename) {
  return db.withTransaction(async (conn) => {
    const [rows] = await conn.query(
      "SELECT profile_pic FROM students WHERE student_id=? AND class_id=? FOR UPDATE",
      [studentId, classId]
    );
    if (!rows.length) throw fail(404, "STUDENT_NOT_IN_CLASS", "Student was not found in this class.");
    await conn.query("UPDATE students SET profile_pic=? WHERE student_id=? AND class_id=?", [filename, studentId, classId]);
    return { oldProfilePic: rows[0].profile_pic, profilePic: filename };
  });
}

async function getStudentScores(classId, studentId, sessionId, termId) {
  const student = await getClassStudent(classId, studentId);
  if (!student) throw fail(404, "STUDENT_NOT_IN_CLASS", "Student was not found in this class.");
  const [rows] = await db.query(
    `SELECT s.subject_id,s.subject_name,s.subject_code,
            rs.ca1_score AS ca1,rs.ca2_score AS ca2,rs.ca3_score AS ca3,
            rs.exam_score AS examination,rs.ca_score AS totalCa,
            rs.total_score AS finalTotal,rs.grade,rs.remarks,
            CASE WHEN rstat.subject_id IS NOT NULL THEN 'not_offered'
                 WHEN rs.result_subject_id IS NOT NULL THEN 'scored' ELSE 'pending' END AS status,
            (rstat.subject_id IS NOT NULL) AS notOffered
     FROM subjects s
     JOIN subject_classes sc ON sc.subject_id=s.subject_id AND sc.class_id=?
     LEFT JOIN student_results sr ON sr.student_id=? AND sr.class_id=? AND sr.session_id=? AND sr.term_id=?
     LEFT JOIN result_subjects rs ON rs.result_id=sr.result_id AND rs.subject_id=s.subject_id
     LEFT JOIN result_subject_statuses rstat ON rstat.student_id=? AND rstat.class_id=? AND rstat.session_id=? AND rstat.term_id=? AND rstat.subject_id=s.subject_id
     ORDER BY s.subject_name`,
    [classId, studentId, classId, sessionId, termId, studentId, classId, sessionId, termId]
  );
  const classAverages = await getClassAverages(classId, sessionId, termId);
  const scores = rows.map((row) => ({
    ...row,
    notOffered: Boolean(row.notOffered),
    ca1: row.status === "scored" && row.ca1 !== null ? Number(row.ca1) : null,
    ca2: row.status === "scored" && row.ca2 !== null ? Number(row.ca2) : null,
    ca3: row.status === "scored" && row.ca3 !== null ? Number(row.ca3) : null,
    examination: row.status === "scored" && row.examination !== null ? Number(row.examination) : null,
    totalCa: row.status === "scored" && row.totalCa !== null ? Number(row.totalCa) : null,
    finalTotal: row.status === "scored" && row.finalTotal !== null ? Number(row.finalTotal) : null,
    classAverage: classAverages.get(Number(row.subject_id)) ?? null,
    firstTest: row.status === "scored" && row.ca1 !== null ? Number(row.ca1) : null,
    secondTest: row.status === "scored" && row.ca2 !== null ? Number(row.ca2) : null,
    thirdTest: row.status === "scored" && row.ca3 !== null ? Number(row.ca3) : null,
    exam: row.status === "scored" && row.examination !== null ? Number(row.examination) : null,
    total: row.status === "scored" && row.finalTotal !== null ? Number(row.finalTotal) : null,
    studentAverage: row.status === "scored" && row.finalTotal !== null ? Number(row.finalTotal) : null,
    grade: row.status === "scored" ? calculateGrade(Number(row.finalTotal)) : null,
    remarks: row.status === "scored" ? gradeRemark(calculateGrade(Number(row.finalTotal))) : null,
  }));
  const summary = await getResultSummaryForPeriod(classId, studentId, sessionId, termId);
  return { student, sessionId, termId, sessionName: summary?.session_name ?? null, termName: summary?.term_name ?? null,
    resumptionDate: summary?.resumption_date ?? null, teacherComment: summary?.teacher_comment ?? "", summary, scores };
}

async function getResultSummaryForPeriod(classId, studentId, sessionId, termId, conn = db) {
  const [rows] = await conn.query(
    `SELECT sr.result_id,sr.total_score,sr.average_score,
            AVG(CASE WHEN rstat.subject_id IS NULL AND rs.result_subject_id IS NOT NULL THEN CASE
              WHEN rs.total_score>=80 THEN 5 WHEN rs.total_score>=70 THEN 4 WHEN rs.total_score>=60 THEN 3
              WHEN rs.total_score>=50 THEN 2 WHEN rs.total_score>=40 THEN 1 ELSE 0 END END) gpa,
            AVG(CASE WHEN rstat.subject_id IS NULL AND rs.result_subject_id IS NOT NULL THEN CASE
              WHEN rs.total_score>=80 THEN 5 WHEN rs.total_score>=70 THEN 4 WHEN rs.total_score>=60 THEN 3
              WHEN rs.total_score>=50 THEN 2 WHEN rs.total_score>=40 THEN 1 ELSE 0 END END) cgpa,
            sr.grade,sr.teacher_comment,
            sr.class_position,sr.total_students,sr.remarks,
            s.session_id,s.session_name,t.term_id,t.term_name,
            DATE_FORMAT(rps.resumption_date,'%Y-%m-%d') AS resumption_date,
            COUNT(DISTINCT CASE WHEN rstat.subject_id IS NULL THEN sc.subject_id END) applicable_subject_count,
            COUNT(DISTINCT CASE WHEN rstat.subject_id IS NULL AND rs.result_subject_id IS NOT NULL THEN sc.subject_id END) completed_subject_count,
            COUNT(DISTINCT CASE WHEN rstat.subject_id IS NOT NULL THEN sc.subject_id END) not_offered_subject_count
     FROM subject_classes sc
     LEFT JOIN student_results sr ON sr.student_id=? AND sr.class_id=? AND sr.session_id=? AND sr.term_id=?
     LEFT JOIN sessions s ON s.session_id=sr.session_id
     LEFT JOIN terms t ON t.term_id=sr.term_id
     LEFT JOIN results_period_settings rps ON rps.session_id=sr.session_id AND rps.term_id=sr.term_id
     LEFT JOIN result_subject_statuses rstat ON rstat.student_id=? AND rstat.class_id=? AND rstat.session_id=? AND rstat.term_id=? AND rstat.subject_id=sc.subject_id
     LEFT JOIN result_subjects rs ON rs.result_id=sr.result_id AND rs.subject_id=sc.subject_id
     WHERE sc.class_id=?
     GROUP BY sr.result_id,sr.total_score,sr.average_score,sr.grade,sr.teacher_comment,sr.class_position,sr.total_students,sr.remarks,
              s.session_id,s.session_name,t.term_id,t.term_name,rps.resumption_date`,
    [studentId, classId, sessionId, termId, studentId, classId, sessionId, termId, classId]
  );
  const row = rows[0];
  if (!row) return null;
  const applicable = Number(row.applicable_subject_count);
  const completed = Number(row.completed_subject_count);
  const complete = applicable > 0 && completed === applicable;
  return {
    ...row,
    grade: complete ? calculateGrade(Number(row.average_score)) : null,
    class_position: complete ? row.class_position : null,
    total_students: complete ? row.total_students : 0,
    total_score: Number(row.total_score || 0),
    average_score: completed ? Number(row.average_score) : null,
    gpa: completed ? Number(row.gpa || 0) : null,
    cgpa: completed ? Number(row.cgpa || 0) : 0,
    applicable_subject_count: applicable,
    completed_subject_count: completed,
    not_offered_subject_count: Number(row.not_offered_subject_count),
    pending_subject_count: Math.max(0, applicable - completed),
    completion_status: complete ? "complete" : "incomplete",
  };
}

function calculateGrade(score) {
  if (score >= 80) return "A";
  if (score >= 70) return "B";
  if (score >= 60) return "C";
  if (score >= 50) return "D";
  if (score >= 40) return "E";
  return "F";
}

function gradeRemark(grade) {
  return ({ A: "EXCELLENT", B: "VERY GOOD", C: "GOOD", D: "PASS", E: "FAIR", F: "FAIL" })[grade] || null;
}

async function refreshClassPositions(conn, classId, sessionId, termId) {
  await conn.query(
    "UPDATE student_results SET class_position=0,total_students=0 WHERE class_id=? AND session_id=? AND term_id=?",
    [classId, sessionId, termId]
  );
  const [eligible] = await conn.query(
    `SELECT sr.result_id,sr.average_score,sr.total_score,
            COUNT(DISTINCT CASE WHEN rstat.subject_id IS NULL THEN sc.subject_id END) applicable_count,
            COUNT(DISTINCT CASE WHEN rstat.subject_id IS NULL AND rs.result_subject_id IS NOT NULL THEN sc.subject_id END) completed_count
     FROM student_results sr
     JOIN subject_classes sc ON sc.class_id=sr.class_id
     LEFT JOIN result_subject_statuses rstat ON rstat.student_id=sr.student_id AND rstat.class_id=sr.class_id AND rstat.session_id=sr.session_id AND rstat.term_id=sr.term_id AND rstat.subject_id=sc.subject_id
     LEFT JOIN result_subjects rs ON rs.result_id=sr.result_id AND rs.subject_id=sc.subject_id
     WHERE sr.class_id=? AND sr.session_id=? AND sr.term_id=?
     GROUP BY sr.result_id,sr.average_score,sr.total_score
     HAVING applicable_count>0 AND completed_count=applicable_count
     ORDER BY sr.average_score DESC,sr.total_score DESC,sr.result_id ASC`,
    [classId, sessionId, termId]
  );
  let rank = 0;
  let previousKey = null;
  for (let i = 0; i < eligible.length; i++) {
    const key = `${Number(eligible[i].average_score).toFixed(2)}:${Number(eligible[i].total_score).toFixed(2)}`;
    if (key !== previousKey) rank += 1;
    previousKey = key;
    await conn.query("UPDATE student_results SET class_position=?,total_students=? WHERE result_id=?", [rank, eligible.length, eligible[i].result_id]);
  }
}

async function saveStudentScores(classId, studentId, sessionId, termId, scores, notOfferedSubjectIds = [], teacherComment) {
  const savedResult = await db.withTransaction(async (conn) => {
    const student = await getClassStudent(classId, studentId, conn);
    if (!student) throw fail(404, "STUDENT_NOT_IN_CLASS", "Student was not found in this class.");
    const [allSubjects] = await conn.query("SELECT subject_id FROM subject_classes WHERE class_id=?", [classId]);
    const requiredSubjectIds = allSubjects.map((row) => Number(row.subject_id)).sort((a, b) => a - b);
    const requestedIds = scores.map((item) => Number(item.subjectId)).sort((a, b) => a - b);
    const offeredIds = new Set(requiredSubjectIds);
    const requestedOfferedIds = notOfferedSubjectIds.map(Number);
    const unknownIds = [...new Set([...requestedIds, ...requestedOfferedIds])].filter((id) => !offeredIds.has(id));
    if (unknownIds.length) throw fail(422, "SUBJECT_NOT_OFFERED", "Every submitted subject must be offered by this class.");
    const scoredIds = new Set(requestedIds);
    const finalNotOfferedIds = [...new Set(requestedOfferedIds)].filter((id) => !scoredIds.has(id));

    const hasTeacherComment = teacherComment !== undefined;
    let resultId = null;
    if (scores.length) {
      const [insert] = await conn.query(
        `INSERT INTO student_results(student_id,session_id,term_id,class_id) VALUES(?,?,?,?)
         ON DUPLICATE KEY UPDATE result_id=LAST_INSERT_ID(result_id),class_id=VALUES(class_id)`,
        [studentId, sessionId, termId, classId]
      );
      resultId = insert.insertId;
    } else {
      const [existing] = await conn.query(
        "SELECT result_id FROM student_results WHERE student_id=? AND class_id=? AND session_id=? AND term_id=? LIMIT 1",
        [studentId, classId, sessionId, termId]
      );
      resultId = existing[0]?.result_id || null;
    }

    if (!resultId && hasTeacherComment && teacherComment !== "") {
      const [insert] = await conn.query(
        `INSERT INTO student_results(student_id,session_id,term_id,class_id,teacher_comment) VALUES(?,?,?,?,?)
         ON DUPLICATE KEY UPDATE result_id=LAST_INSERT_ID(result_id),class_id=VALUES(class_id)`,
        [studentId, sessionId, termId, classId, teacherComment]
      );
      resultId = insert.insertId;
    }
    if (resultId) {
      await conn.query(
        "UPDATE student_results SET administrator_remark=COALESCE(NULLIF(administrator_remark,''),?) WHERE result_id=?",
        [remarkForResultId(resultId), resultId]
      );
    }
    if (resultId && hasTeacherComment) {
      await conn.query("UPDATE student_results SET teacher_comment=? WHERE result_id=?", [teacherComment, resultId]);
    }

    const savedScores = [];
    for (const item of scores) {
      const caTotal = Number((item.ca1 + item.ca2 + item.ca3).toFixed(2));
      const finalTotal = Number((caTotal + item.examination).toFixed(2));
      const grade = calculateGrade(finalTotal);
      savedScores.push({
        subjectId: Number(item.subjectId),
        ca1: item.ca1,
        ca2: item.ca2,
        ca3: item.ca3,
        examination: item.examination,
        totalCa: caTotal,
        finalTotal,
        percentage: finalTotal,
        grade,
      });
      const [saved] = await conn.query(
        "SELECT result_subject_id FROM result_subjects WHERE result_id=? AND subject_id=?",
        [resultId, item.subjectId]
      );
      if (saved.length) {
        await conn.query(
          `UPDATE result_subjects SET ca1_score=?,ca2_score=?,ca3_score=?,ca_score=?,mid_term_score=0,
           exam_score=?,total_score=?,grade=?,remarks=? WHERE result_subject_id=?`,
          [item.ca1, item.ca2, item.ca3, caTotal, item.examination, finalTotal, grade, grade, saved[0].result_subject_id]
        );
      } else {
        await conn.query(
          `INSERT INTO result_subjects(result_id,subject_id,ca1_score,ca2_score,ca3_score,ca_score,mid_term_score,exam_score,total_score,grade,remarks)
           VALUES(?,?,?,?,?,?,0,?,?,?,?)`,
          [resultId, item.subjectId, item.ca1, item.ca2, item.ca3, caTotal, item.examination, finalTotal, grade, grade]
        );
      }
      await conn.query(
        "DELETE FROM result_subject_statuses WHERE student_id=? AND class_id=? AND session_id=? AND term_id=? AND subject_id=?",
        [studentId, classId, sessionId, termId, item.subjectId]
      );
    }

    for (const subjectId of finalNotOfferedIds) {
      await conn.query(
        `INSERT INTO result_subject_statuses(student_id,class_id,session_id,term_id,subject_id,status)
         VALUES(?,?,?,?,?,'not_offered') ON DUPLICATE KEY UPDATE status='not_offered'`,
        [studentId, classId, sessionId, termId, subjectId]
      );
    }

    let totalScore = 0;
    let average = 0;
    let gpa = 0;
    let applicableCount = requiredSubjectIds.length - finalNotOfferedIds.length;
    let completedCount = 0;
    const [aggregateRows] = await conn.query(
      `SELECT COUNT(DISTINCT CASE WHEN rstat.subject_id IS NULL THEN sc.subject_id END) applicable_count,
              COUNT(DISTINCT CASE WHEN rstat.subject_id IS NULL AND rs.result_subject_id IS NOT NULL THEN sc.subject_id END) completed_count,
              COALESCE(SUM(CASE WHEN rstat.subject_id IS NULL THEN rs.total_score ELSE 0 END),0) total_score,
              AVG(CASE WHEN rstat.subject_id IS NULL THEN rs.total_score END) average_score,
              AVG(CASE WHEN rstat.subject_id IS NULL AND rs.result_subject_id IS NOT NULL THEN CASE
                WHEN rs.total_score>=80 THEN 5 WHEN rs.total_score>=70 THEN 4 WHEN rs.total_score>=60 THEN 3
                WHEN rs.total_score>=50 THEN 2 WHEN rs.total_score>=40 THEN 1 ELSE 0 END END) gpa
       FROM subject_classes sc
       LEFT JOIN result_subject_statuses rstat ON rstat.student_id=? AND rstat.class_id=? AND rstat.session_id=? AND rstat.term_id=? AND rstat.subject_id=sc.subject_id
       LEFT JOIN result_subjects rs ON rs.result_id=? AND rs.subject_id=sc.subject_id
       WHERE sc.class_id=?`,
      [studentId, classId, sessionId, termId, resultId, classId]
    );
    const aggregate = aggregateRows[0];
    applicableCount = Number(aggregate.applicable_count);
    completedCount = Number(aggregate.completed_count);
    const complete = applicableCount > 0 && completedCount === applicableCount;
    totalScore = Number(Number(aggregate.total_score).toFixed(2));
    average = Number(Number(aggregate.average_score || 0).toFixed(2));
    gpa = Number(Number(aggregate.gpa || 0).toFixed(2));
    const overallGrade = complete ? calculateGrade(average) : "";
    if (resultId) {
      await conn.query(
        "UPDATE student_results SET total_score=?,average_score=?,grade=?,gpa=?,cgpa=? WHERE result_id=?",
        [totalScore.toFixed(2), average.toFixed(2), overallGrade, gpa.toFixed(2), gpa.toFixed(2), resultId]
      );
    }
    await refreshClassPositions(conn, classId, sessionId, termId);
    return {
      resultId, student, sessionId, termId, totalScore, averageScore: completedCount ? average : null,
      grade: complete && resultId ? calculateGrade(average) : null, gpa: completedCount ? gpa : null, completionStatus: complete ? "complete" : "incomplete",
      completedSubjectCount: completedCount, applicableSubjectCount: applicableCount,
      scores: savedScores, notOfferedSubjectIds: finalNotOfferedIds,
      teacherComment: hasTeacherComment ? teacherComment : (resultId ? (await conn.query("SELECT teacher_comment FROM student_results WHERE result_id=?", [resultId]))[0][0]?.teacher_comment ?? "" : ""),
    };
  });
  invalidateClassAverages(classId, sessionId, termId);
  return savedResult;
}

async function getStudentResults(classId, studentId, sessionId, termId, studentOverride = null) {
  const student = studentOverride || await getClassStudent(classId, studentId);
  if (!student) throw fail(404, "STUDENT_NOT_IN_CLASS", "Student was not found in this class.");
  const [rows] = await db.query(
    `SELECT s.subject_id,s.subject_name,s.subject_code,
            rs.ca1_score AS ca1,rs.ca2_score AS ca2,rs.ca3_score AS ca3,
            rs.ca_score AS totalCa,rs.exam_score AS examination,
            rs.total_score AS finalTotal,rs.grade,rs.remarks,
            CASE WHEN rstat.subject_id IS NOT NULL THEN 'not_offered'
                 WHEN rs.result_subject_id IS NOT NULL THEN 'scored' ELSE 'pending' END AS status,
            (rstat.subject_id IS NOT NULL) AS notOffered
     FROM subject_classes sc JOIN subjects s ON s.subject_id=sc.subject_id
     LEFT JOIN student_results sr ON sr.student_id=? AND sr.class_id=? AND sr.session_id=? AND sr.term_id=?
     LEFT JOIN result_subjects rs ON rs.result_id=sr.result_id AND rs.subject_id=s.subject_id
     LEFT JOIN result_subject_statuses rstat ON rstat.student_id=? AND rstat.class_id=? AND rstat.session_id=? AND rstat.term_id=? AND rstat.subject_id=s.subject_id
     WHERE sc.class_id=? ORDER BY s.subject_name`,
    [studentId, classId, sessionId, termId, studentId, classId, sessionId, termId, classId]
  );
  const classAverages = await getClassAverages(classId, sessionId, termId);
  const subjects = rows.map((row) => {
    const scored = row.status === "scored";
    return {
      ...row,
      notOffered: Boolean(row.notOffered),
      ca1: scored && row.ca1 !== null ? Number(row.ca1) : null,
      ca2: scored && row.ca2 !== null ? Number(row.ca2) : null,
      ca3: scored && row.ca3 !== null ? Number(row.ca3) : null,
      totalCa: scored && row.totalCa !== null ? Number(row.totalCa) : null,
      examination: scored && row.examination !== null ? Number(row.examination) : null,
      finalTotal: scored && row.finalTotal !== null ? Number(row.finalTotal) : null,
      classAverage: classAverages.get(Number(row.subject_id)) ?? null,
      firstTest: scored && row.ca1 !== null ? Number(row.ca1) : null,
      firstTestMaximum: 10,
      secondTest: scored && row.ca2 !== null ? Number(row.ca2) : null,
      secondTestMaximum: 10,
      thirdTest: scored && row.ca3 !== null ? Number(row.ca3) : null,
      assessment: scored && row.ca3 !== null ? Number(row.ca3) : null,
      assessmentMaximum: 10,
      exam: scored && row.examination !== null ? Number(row.examination) : null,
      examinationMaximum: 70,
      total: scored && row.finalTotal !== null ? Number(row.finalTotal) : null,
      totalMaximum: 100,
      studentAverage: scored && row.finalTotal !== null ? Number(row.finalTotal) : null,
      grade: scored ? calculateGrade(Number(row.finalTotal)) : null,
      remarks: scored ? gradeRemark(calculateGrade(Number(row.finalTotal))) : null,
      remark: scored ? gradeRemark(calculateGrade(Number(row.finalTotal))) : null,
    };
  });
  const computedSummary = await getResultSummaryForPeriod(classId, studentId, sessionId, termId);
  const summary = computedSummary?.result_id ? computedSummary : null;
  return { student, sessionId, termId, sessionName: computedSummary?.session_name ?? null, termName: computedSummary?.term_name ?? null,
    resumptionDate: computedSummary?.resumption_date ?? null, teacherComment: summary?.teacher_comment ?? "", summary,
    subjects };
}

async function getStudentResultsForPin(studentId, sessionId, termId) {
  const [resultRows] = await db.query(
    `SELECT sr.class_id,sr.administrator_remark,sr.promotion_decision,sr.next_term_fee,
            st.student_id,st.admission_number,st.first_name,st.middle_name,st.last_name,
            st.gender,st.status,st.profile_pic,c.class_name,
            CONCAT_WS(' ',ct.first_name,NULLIF(ct.other_names,''),ct.last_name) AS class_teacher_name,
            (SELECT COUNT(*) FROM students enrolled WHERE enrolled.class_id=sr.class_id AND enrolled.status<>'Deleted') AS class_size
     FROM student_results sr
     JOIN students st ON st.student_id=sr.student_id
     JOIN classes c ON c.class_id=sr.class_id
     LEFT JOIN staff ct ON ct.id=c.class_teacher_id
     WHERE sr.student_id=? AND sr.session_id=? AND sr.term_id=? LIMIT 1`,
    [studentId, sessionId, termId]
  );
  if (!resultRows.length) return null;
  const classId = Number(resultRows[0].class_id);
  return getStudentResults(classId, studentId, sessionId, termId, { ...resultRows[0], class_id: classId });
}

async function getClassStandings(classId, sessionId, termId) {
  const [rows] = await db.query(
    `SELECT st.student_id,st.admission_number,st.first_name,st.middle_name,st.last_name,
            sr.result_id,
            COUNT(DISTINCT CASE WHEN rstat.subject_id IS NULL THEN sc.subject_id END) applicable_subject_count,
            COUNT(DISTINCT CASE WHEN rstat.subject_id IS NULL AND rs.result_subject_id IS NOT NULL THEN sc.subject_id END) completed_subject_count,
            COUNT(DISTINCT CASE WHEN rstat.subject_id IS NOT NULL THEN sc.subject_id END) not_offered_subject_count,
            COALESCE(SUM(CASE WHEN rstat.subject_id IS NULL THEN rs.total_score ELSE 0 END),0) total_score,
            AVG(CASE WHEN rstat.subject_id IS NULL THEN rs.total_score END) average_score
     FROM students st
     LEFT JOIN student_results sr ON sr.student_id=st.student_id AND sr.class_id=st.class_id AND sr.session_id=? AND sr.term_id=?
     LEFT JOIN subject_classes sc ON sc.class_id=st.class_id
     LEFT JOIN result_subject_statuses rstat ON rstat.student_id=st.student_id AND rstat.class_id=st.class_id AND rstat.session_id=? AND rstat.term_id=? AND rstat.subject_id=sc.subject_id
     LEFT JOIN result_subjects rs ON rs.result_id=sr.result_id AND rs.subject_id=sc.subject_id
     WHERE st.class_id=?
     GROUP BY st.student_id,st.admission_number,st.first_name,st.middle_name,st.last_name,sr.result_id
     ORDER BY st.last_name,st.first_name,st.student_id`,
    [sessionId, termId, sessionId, termId, classId]
  );
  const completeRows = rows.filter((row) => Number(row.applicable_subject_count) > 0 && Number(row.completed_subject_count) === Number(row.applicable_subject_count));
  completeRows.sort((a, b) => Number(b.average_score) - Number(a.average_score) || Number(b.total_score) - Number(a.total_score));
  await db.query(
    "UPDATE student_results SET class_position=0,total_students=0 WHERE class_id=? AND session_id=? AND term_id=?",
    [classId, sessionId, termId]
  );
  const ranks = new Map();
  let rank = 0;
  let previousKey = null;
  for (let index = 0; index < completeRows.length; index++) {
    const row = completeRows[index];
    const key = `${Number(row.average_score).toFixed(2)}:${Number(row.total_score).toFixed(2)}`;
    if (key !== previousKey) rank += 1;
    previousKey = key;
    ranks.set(Number(row.student_id), rank);
    if (row.result_id) {
      await db.query(
        "UPDATE student_results SET class_position=?,total_students=? WHERE result_id=?",
        [rank, completeRows.length, row.result_id]
      );
    }
  }
  const standings = rows.map((row) => {
    const applicableCount = Number(row.applicable_subject_count);
    const completedCount = Number(row.completed_subject_count);
    const complete = applicableCount > 0 && completedCount === applicableCount;
    return {
      ...row,
      total_score: Number(Number(row.total_score || 0).toFixed(2)),
      average_score: row.average_score === null ? null : Number(Number(row.average_score).toFixed(2)),
      applicable_subject_count: applicableCount,
      completed_subject_count: completedCount,
      pending_subject_count: Math.max(0, applicableCount - completedCount),
      not_offered_subject_count: Number(row.not_offered_subject_count),
      completion_status: complete ? "complete" : "incomplete",
      class_position: complete ? ranks.get(Number(row.student_id)) : null,
    };
  });
  return {
    classId,
    sessionId,
    termId,
    requiredSubjectCount: rows.reduce((max, row) => Math.max(max, Number(row.applicable_subject_count) + Number(row.not_offered_subject_count)), 0),
    standings,
  };
}

async function setActivePeriod(sessionId, termId, adminId) {
  const [sessions] = await db.query("SELECT session_id FROM sessions WHERE session_id=?", [sessionId]);
  const [terms] = await db.query("SELECT term_id FROM terms WHERE term_id=?", [termId]);
  if (!sessions.length || !terms.length) throw fail(422, "INVALID_PERIOD", "Selected academic session or term does not exist.");
  await db.query(
    `INSERT INTO results_active_period(setting_id,session_id,term_id,updated_by)
     VALUES(1,?,?,?) ON DUPLICATE KEY UPDATE session_id=VALUES(session_id),term_id=VALUES(term_id),updated_by=VALUES(updated_by)`,
    [sessionId, termId, adminId]
  );
  return getActivePeriod();
}

async function updateReportCardDetails(classId, studentId, sessionId, termId, updates) {
  const [rows] = await db.query(
    `SELECT result_id FROM student_results
     WHERE class_id=? AND student_id=? AND session_id=? AND term_id=? LIMIT 1`,
    [classId, studentId, sessionId, termId]
  );
  if (!rows.length) throw fail(404, "RESULT_NOT_FOUND", "No result record exists for this student and academic period.");

  const columns = {
    administratorRemark: "administrator_remark",
    promotionDecision: "promotion_decision",
    nextTermFee: "next_term_fee",
  };
  const fields = Object.keys(updates);
  if (fields.length) {
    const setClause = fields.map((field) => `\`${columns[field]}\`=?`).join(",");
    await db.query(
      `UPDATE student_results SET ${setClause} WHERE result_id=?`,
      [...fields.map((field) => updates[field]), rows[0].result_id]
    );
  }
  const [[details]] = await db.query(
    "SELECT administrator_remark,promotion_decision,next_term_fee FROM student_results WHERE result_id=?",
    [rows[0].result_id]
  );
  return {
    resultId: Number(rows[0].result_id),
    administratorRemark: details.administrator_remark,
    promotionDecision: details.promotion_decision,
    nextTermFee: details.next_term_fee == null ? null : Number(details.next_term_fee),
  };
}

module.exports = { listClasses, listAcademicSessions, listAcademicTerms, createAcademicSession, createAcademicTerm, loginClass, getActivePeriod, getReportPeriod, getPeriodSettings, setResumptionDate, getTeacherContext, listStudents, listClassSubjects, saveStudentPassport, getStudentScores, saveStudentScores, getStudentResults, getStudentResultsForPin, getClassStandings, setActivePeriod, updateReportCardDetails, fail };
