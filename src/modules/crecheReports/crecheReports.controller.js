const model = require("./crecheReports.model");
const resultsModel = require("../results/results.model");

const textFields = {
  childName: { max: 150 },
  age: { max: 50 },
  oralSpeechWork: { max: 1000 },
  independence: { max: 1000 },
  controlOfMovement: { max: 1000 },
  oralNumberWork: { max: 1000 },
  responsibility: { max: 1000 },
  sociability: { max: 1000 },
  nurseryRhymes: { max: 1000 },
  singing: { max: 1000 },
  games: { max: 1000 },
  teacherRemarks: { max: 2000 },
  conduct: { max: 500 },
  schoolCloses: { max: 60 },
  schoolReopens: { max: 60 },
};

function validId(value) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function normalizeText(value, field, max, errors) {
  if (typeof value !== "string" || !value.trim()) {
    errors[field] = `${field} is required.`;
    return null;
  }
  const normalized = value.trim();
  if (normalized.length > max) {
    errors[field] = `${field} must be ${max} characters or fewer.`;
    return null;
  }
  return normalized;
}

async function createCrecheReport(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const body = req.body || {};
  const errors = {};
  const classId = validId(body.classId);
  const termId = validId(body.termId);
  if (!classId) errors.classId = "Select a valid class.";
  if (!termId) errors.termId = "Select a valid term.";

  const report = { classId, termId };
  report.admissionNumber = normalizeText(body.admissionNumber, "admissionNumber", 50, errors);
  for (const [field, config] of Object.entries(textFields)) {
    report[field] = normalizeText(body[field], field, config.max, errors);
  }

  if (body.nextTermFee === undefined || body.nextTermFee === null || body.nextTermFee === "") {
    errors.nextTermFee = "nextTermFee is required.";
  } else {
    const rawFee = String(body.nextTermFee);
    if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(rawFee)) {
      errors.nextTermFee = "nextTermFee must be a non-negative amount with up to two decimal places.";
    } else {
      report.nextTermFee = Number(rawFee);
    }
  }

  if (body.sessionId === undefined || body.sessionId === null) {
    try {
      const activePeriod = await resultsModel.getActivePeriod();
      report.sessionId = validId(activePeriod?.session_id);
      if (!report.sessionId) errors.sessionId = "No active academic session is configured; provide sessionId or ask an admin to configure one.";
    } catch (error) {
      console.error("[crecheReports] active session lookup:", error);
      return res.status(503).json({ success: false, code: "ACTIVE_SESSION_UNAVAILABLE", message: "Unable to determine the active academic session." });
    }
  } else {
    report.sessionId = validId(body.sessionId);
    if (!report.sessionId) errors.sessionId = "sessionId must be a valid session ID, null, or omitted.";
  }

  if (Object.keys(errors).length) {
    return res.status(422).json({
      success: false,
      code: "INVALID_CRECHE_REPORT",
      message: "Please correct the report fields and try again.",
      errors,
    });
  }

  try {
    const saved = await model.createCrecheReport(report);
    return res.status(201).json({
      success: true,
      message: "Creche progress report saved successfully.",
      report: { reportId: saved.reportId },
    });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, code: error.code, message: error.message });
    console.error("[crecheReports] createCrecheReport:", error);
    return res.status(500).json({ success: false, message: "Unable to save the creche progress report." });
  }
}

module.exports = { createCrecheReport };
