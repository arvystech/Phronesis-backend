const jwt = require("jsonwebtoken");
const fs = require("fs");
const path = require("path");
const model = require("./results.model");
const upload = require("../../middlewares/multer");

const passportUpload = upload.single("passport");

function handlePassportUpload(req, res, next) {
  passportUpload(req, res, (error) => {
    if (!error) return next();
    const message = error.code === "LIMIT_FILE_SIZE"
      ? "Passport image must be 5 MB or smaller."
      : error.code === "INVALID_FILE_TYPE"
        ? error.message
        : "Unable to receive the passport image.";
    return res.status(400).json({ success: false, code: error.code || "INVALID_UPLOAD", message });
  });
}

function detectImageExtension(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return ".jpg";
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return ".png";
  if (buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return ".webp";
  return null;
}

async function removeUploadedFile(filePath) {
  if (!filePath) return;
  try { await fs.promises.unlink(filePath); }
  catch (error) { if (error.code !== "ENOENT") console.error("[results] failed to remove passport image:", error); }
}

async function removeOldPassport(filename) {
  if (typeof filename !== "string" || filename === "NULL") return;
  // Existing uploads use UUID filenames. Only remove those known local names;
  // never interpret a stored URL or arbitrary path as a filesystem path.
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpe?g|png|webp)$/i.test(filename)) return;
  const uploadDir = path.resolve(__dirname, "../../../frontend/uploads");
  await removeUploadedFile(path.join(uploadDir, filename));
}

async function uploadPassport(req, res) {
  const studentId = Number(req.params.studentId);
  if (!Number.isSafeInteger(studentId) || studentId < 1) {
    await removeUploadedFile(req.file?.path);
    return res.status(400).json({ success: false, code: "INVALID_STUDENT_ID", message: "A valid student ID is required." });
  }
  if (!req.file) return res.status(400).json({ success: false, code: "PASSPORT_REQUIRED", message: "Choose a passport image to upload." });

  let filename;
  let finalPath;
  try {
    const content = await fs.promises.readFile(req.file.path);
    const extension = detectImageExtension(content);
    if (!extension) {
      await removeUploadedFile(req.file.path);
      return res.status(400).json({ success: false, code: "INVALID_IMAGE_CONTENT", message: "The uploaded file is not a valid JPEG, PNG, or WebP image." });
    }

    const uploadDir = path.resolve(__dirname, "../../../frontend/uploads");
    filename = `${path.parse(req.file.filename).name}${extension}`;
    finalPath = path.join(uploadDir, filename);
    if (finalPath !== req.file.path) await fs.promises.rename(req.file.path, finalPath);

    const saved = await model.saveStudentPassport(req.resultsTeacher.classId, studentId, filename);
    await removeOldPassport(saved.oldProfilePic);
    return res.json({
      success: true,
      message: "Student passport uploaded successfully.",
      studentId,
      classId: req.resultsTeacher.classId,
      profilePic: filename,
      passportUrl: `/uploads/${filename}`,
      filePath: `/uploads/${filename}`,
    });
  } catch (error) {
    await Promise.all([removeUploadedFile(finalPath), removeUploadedFile(req.file.path)]);
    if (error.status) return res.status(error.status).json({ success: false, code: error.code, message: error.message });
    console.error("[results] passport upload:", error);
    return res.status(500).json({ success: false, message: "Unable to save the student passport." });
  }
}

async function listClasses(_req, res) {
  try { return res.json({ success: true, classes: await model.listClasses() }); }
  catch (error) {
    console.error("[results] list classes:", error);
    return res.status(500).json({ success: false, message: "Unable to load classes." });
  }
}

async function listAcademicSessions(_req, res) {
  try { return res.json({ success: true, sessions: await model.listAcademicSessions() }); }
  catch (error) {
    console.error("[results] list sessions:", error);
    return res.status(500).json({ success: false, message: "Unable to load academic sessions." });
  }
}

async function listAcademicTerms(_req, res) {
  try { return res.json({ success: true, terms: await model.listAcademicTerms() }); }
  catch (error) {
    console.error("[results] list terms:", error);
    return res.status(500).json({ success: false, message: "Unable to load academic terms." });
  }
}

async function createAcademicSession(req, res) {
  try { return res.status(201).json({ success: true, session: await model.createAcademicSession(req.body?.sessionName ?? req.body?.session_name) }); }
  catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, code: error.code, message: error.message });
    console.error("[results] create session:", error);
    return res.status(500).json({ success: false, message: "Unable to create academic session." });
  }
}

async function createAcademicTerm(req, res) {
  try { return res.status(201).json({ success: true, term: await model.createAcademicTerm(req.body?.termName ?? req.body?.term_name) }); }
  catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, code: error.code, message: error.message });
    console.error("[results] create term:", error);
    return res.status(500).json({ success: false, message: "Unable to create academic term." });
  }
}

async function getAdminActivePeriod(_req, res) {
  try {
    const period = await model.getActivePeriod();
    return res.json({ success: true, period });
  } catch (error) {
    console.error("[results] get active period:", error);
    return res.status(500).json({ success: false, message: "Unable to load the active academic period." });
  }
}

async function login(req, res) {
  const classId = Number(req.body?.classId);
  const password = req.body?.password;
  if (!Number.isSafeInteger(classId) || classId < 1 || typeof password !== "string" || !password) {
    return res.status(400).json({ success: false, code: "INVALID_LOGIN", message: "classId and password are required." });
  }
  try {
    const result = await model.loginClass(classId, password);
    if (!result) return res.status(401).json({ success: false, code: "INVALID_CREDENTIALS", message: "Class or password is incorrect." });
    const token = jwt.sign({
      role: "results_teacher",
      classId: result.class.classId,
      sessionId: result.period.session_id,
      termId: result.period.term_id,
    }, process.env.JWT_SECRET, { expiresIn: "8h" });
    res.cookie("results_teacher", token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      maxAge: 8 * 60 * 60 * 1000,
      path: "/",
    });
    return res.json({ success: true, class: result.class, teacher: result.teacher, period: result.period });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, code: error.code, message: error.message });
    console.error("[results] login:", error);
    if (error.code === "ER_BAD_FIELD_ERROR") return res.status(409).json({ success: false, code: "RESULTS_MIGRATION_REQUIRED", message: "Run the Results portal database migration first." });
    return res.status(500).json({ success: false, message: "Unable to sign in to Results." });
  }
}

function logout(_req, res) {
  res.clearCookie("results_teacher", { httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production", path: "/" });
  return res.json({ success: true, message: "Results session ended." });
}

async function me(req, res) {
  try {
    const context = await model.getTeacherContext(req.resultsTeacher.classId, req.resultsTeacher.sessionId, req.resultsTeacher.termId);
    if (!context) return res.status(404).json({ success: false, message: "Results class or academic period no longer exists." });
    return res.json({ success: true, teacher: context, class: { classId: context.class_id, className: context.class_name }, period: { sessionId: context.session_id, sessionName: context.session_name, termId: context.term_id, termName: context.term_name } });
  } catch (error) {
    console.error("[results] auth me:", error);
    return res.status(500).json({ success: false, message: "Unable to load Results session." });
  }
}

async function listStudents(req, res) {
  try { return res.json({ success: true, students: await model.listStudents(req.resultsTeacher.classId) }); }
  catch (error) {
    console.error("[results] roster:", error);
    return res.status(500).json({ success: false, message: "Unable to load class roster." });
  }
}

async function listSubjects(req, res) {
  try { return res.json({ success: true, subjects: await model.listClassSubjects(req.resultsTeacher.classId) }); }
  catch (error) {
    console.error("[results] subjects:", error);
    return res.status(500).json({ success: false, message: "Unable to load class subjects." });
  }
}

function requestPeriod(req, res) {
  const sessionId = Number(req.body?.sessionId ?? req.query.sessionId ?? req.resultsTeacher.sessionId);
  const termId = Number(req.body?.termId ?? req.query.termId ?? req.resultsTeacher.termId);
  if (sessionId !== req.resultsTeacher.sessionId || termId !== req.resultsTeacher.termId) {
    res.status(403).json({ success: false, code: "PERIOD_ACCESS_DENIED", message: "This session can only access its active academic period." });
    return null;
  }
  return { sessionId, termId };
}

function validScores(scores, notOfferedSubjectIds) {
  if (!Array.isArray(scores)) return "scores must be an array.";
  if (notOfferedSubjectIds !== undefined && !Array.isArray(notOfferedSubjectIds)) return "notOfferedSubjectIds must be an array.";
  const notOffered = notOfferedSubjectIds || [];
  const notOfferedSeen = new Set();
  for (const subjectId of notOffered) {
    const id = Number(subjectId);
    if (!Number.isSafeInteger(id) || id < 1 || notOfferedSeen.has(id)) return "notOfferedSubjectIds must contain unique positive subject IDs.";
    notOfferedSeen.add(id);
  }
  const seen = new Set();
  for (const score of scores) {
    const subjectId = Number(score?.subjectId);
    if (!Number.isSafeInteger(subjectId) || subjectId < 1 || seen.has(subjectId)) return "Each score needs a unique valid subjectId.";
    seen.add(subjectId);
    for (const [field, max] of [["ca1", 10], ["ca2", 10], ["ca3", 10], ["examination", 70]]) {
      const value = score?.[field];
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > max) return `${field} must be a number from 0 to ${max}.`;
    }
  }
  return null;
}

async function getScores(req, res) {
  const period = requestPeriod(req, res);
  if (!period) return;
  try {
    const result = await model.getStudentScores(req.resultsTeacher.classId, req.params.studentId, period.sessionId, period.termId);
    return res.json({ success: true, ...result });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, code: error.code, message: error.message });
    console.error("[results] get scores:", error);
    return res.status(500).json({ success: false, message: "Unable to load student scores." });
  }
}

async function saveScores(req, res) {
  const period = requestPeriod(req, res);
  if (!period) return;
  const hasTeacherComment = Object.prototype.hasOwnProperty.call(req.body || {}, "teacherComment");
  const teacherComment = req.body?.teacherComment;
  if (hasTeacherComment && (typeof teacherComment !== "string" || teacherComment.length > 500)) {
    return res.status(422).json({ success: false, code: "INVALID_TEACHER_COMMENT", message: "teacherComment must be text of 500 characters or fewer." });
  }
  const scores = req.body?.scores ?? (hasTeacherComment ? [] : undefined);
  const notOfferedSubjectIds = req.body?.notOfferedSubjectIds ?? [];
  const validationError = validScores(scores, notOfferedSubjectIds);
  if (validationError) return res.status(422).json({ success: false, code: "INVALID_SCORES", message: validationError });
  try {
    const result = await model.saveStudentScores(req.resultsTeacher.classId, req.params.studentId, period.sessionId, period.termId, scores, notOfferedSubjectIds, hasTeacherComment ? teacherComment : undefined);
    return res.json({ success: true, ...result, message: "Student scores saved." });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, code: error.code, message: error.message });
    console.error("[results] save scores:", error);
    return res.status(500).json({ success: false, message: "Unable to save student scores." });
  }
}

async function standings(req, res) {
  try {
    const data = await model.getClassStandings(req.resultsTeacher.classId, req.resultsTeacher.sessionId, req.resultsTeacher.termId);
    return res.json({ success: true, ...data });
  } catch (error) {
    console.error("[results] standings:", error);
    return res.status(500).json({ success: false, message: "Unable to load class standings." });
  }
}

async function studentResults(req, res) {
  try {
    const data = await model.getStudentResults(req.resultsTeacher.classId, req.params.studentId, req.resultsTeacher.sessionId, req.resultsTeacher.termId);
    return res.json({ success: true, ...data });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, code: error.code, message: error.message });
    console.error("[results] student results:", error);
    return res.status(500).json({ success: false, message: "Unable to load student results." });
  }
}

async function getResumptionDate(req, res) {
  try {
    const activePeriod = await model.getActivePeriod();
    const sessionId = Number(req.query.sessionId ?? activePeriod?.session_id);
    const termId = Number(req.query.termId ?? activePeriod?.term_id);
    if (!Number.isSafeInteger(sessionId) || sessionId < 1 || !Number.isSafeInteger(termId) || termId < 1) {
      return res.status(422).json({ success: false, code: "INVALID_PERIOD", message: "Provide valid sessionId and termId, or configure an active academic period." });
    }
    const period = await model.getPeriodSettings(sessionId, termId);
    return res.json({ success: true, period });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, code: error.code, message: error.message });
    console.error("[results] get resumption date:", error);
    return res.status(500).json({ success: false, message: "Unable to load the report card resumption date." });
  }
}

async function updateResumptionDate(req, res) {
  const sessionId = Number(req.body?.sessionId);
  const termId = Number(req.body?.termId);
  const resumptionDate = req.body?.resumptionDate;
  if (!Number.isSafeInteger(sessionId) || sessionId < 1 || !Number.isSafeInteger(termId) || termId < 1) {
    return res.status(422).json({ success: false, code: "INVALID_PERIOD", message: "Valid sessionId and termId are required." });
  }
  if (resumptionDate !== null && (typeof resumptionDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(resumptionDate) || Number.isNaN(Date.parse(`${resumptionDate}T00:00:00Z`)) || new Date(`${resumptionDate}T00:00:00Z`).toISOString().slice(0, 10) !== resumptionDate)) {
    return res.status(422).json({ success: false, code: "INVALID_RESUMPTION_DATE", message: "resumptionDate must be a valid YYYY-MM-DD date or null." });
  }
  try {
    const period = await model.setResumptionDate(sessionId, termId, resumptionDate, req.user.id);
    return res.json({ success: true, period, message: "Report card resumption date updated." });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, code: error.code, message: error.message });
    console.error("[results] update resumption date:", error);
    return res.status(500).json({ success: false, message: "Unable to update the report card resumption date." });
  }
}

async function setActivePeriod(req, res) {
  const sessionId = Number(req.body?.sessionId);
  const termId = Number(req.body?.termId);
  if (!Number.isSafeInteger(sessionId) || sessionId < 1 || !Number.isSafeInteger(termId) || termId < 1) {
    return res.status(422).json({ success: false, code: "INVALID_PERIOD", message: "Valid sessionId and termId are required." });
  }
  try {
    const period = await model.setActivePeriod(sessionId, termId, req.user.id);
    return res.json({ success: true, period });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, code: error.code, message: error.message });
    console.error("[results] set active period:", error);
    return res.status(500).json({ success: false, message: "Unable to update the active academic period." });
  }
}

async function updateReportCardDetails(req, res) {
  const classId = Number(req.params.classId);
  const studentId = Number(req.params.studentId);
  const sessionId = Number(req.body?.sessionId);
  const termId = Number(req.body?.termId);
  if (![classId, studentId, sessionId, termId].every((value) => Number.isSafeInteger(value) && value > 0)) {
    return res.status(422).json({ success: false, code: "INVALID_REPORT_PERIOD", message: "Valid classId, studentId, sessionId, and termId are required." });
  }

  const body = req.body || {};
  const updates = {};
  if (Object.prototype.hasOwnProperty.call(body, "administratorRemark")) {
    if (body.administratorRemark !== null && typeof body.administratorRemark !== "string") {
      return res.status(422).json({ success: false, code: "INVALID_ADMINISTRATOR_REMARK", message: "administratorRemark must be text or null." });
    }
    const value = typeof body.administratorRemark === "string" ? body.administratorRemark.trim() : null;
    if (value && value.length > 500) {
      return res.status(422).json({ success: false, code: "INVALID_ADMINISTRATOR_REMARK", message: "administratorRemark must be 500 characters or fewer." });
    }
    updates.administratorRemark = value || null;
  }
  if (Object.prototype.hasOwnProperty.call(body, "promotionDecision")) {
    if (typeof body.promotionDecision !== "string") {
      return res.status(422).json({ success: false, code: "INVALID_PROMOTION_DECISION", message: "promotionDecision must be text." });
    }
    const value = body.promotionDecision.trim();
    if (!value || value.length > 50) {
      return res.status(422).json({ success: false, code: "INVALID_PROMOTION_DECISION", message: "promotionDecision is required and must be 50 characters or fewer." });
    }
    updates.promotionDecision = value;
  }
  if (Object.prototype.hasOwnProperty.call(body, "nextTermFee")) {
    if (body.nextTermFee === null || body.nextTermFee === "") {
      updates.nextTermFee = null;
    } else {
      const rawFee = String(body.nextTermFee);
      if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(rawFee)) {
        return res.status(422).json({ success: false, code: "INVALID_NEXT_TERM_FEE", message: "nextTermFee must be a non-negative amount with up to two decimal places, or null." });
      }
      updates.nextTermFee = Number(rawFee);
    }
  }
  if (!Object.keys(updates).length) {
    return res.status(422).json({ success: false, code: "NO_REPORT_CARD_FIELDS", message: "Provide at least one report card field to update." });
  }

  try {
    const reportCardDetails = await model.updateReportCardDetails(classId, studentId, sessionId, termId, updates);
    return res.json({ success: true, reportCardDetails, message: "Report card details updated." });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, code: error.code, message: error.message });
    console.error("[results] update report card details:", error);
    return res.status(500).json({ success: false, message: "Unable to update report card details." });
  }
}

module.exports = { listClasses, listAcademicSessions, listAcademicTerms, createAcademicSession, createAcademicTerm, getAdminActivePeriod, login, logout, me, listStudents, listSubjects, getScores, saveScores, standings, studentResults, getResumptionDate, updateResumptionDate, setActivePeriod, updateReportCardDetails, handlePassportUpload, uploadPassport };
