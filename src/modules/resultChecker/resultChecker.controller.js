const model = require("./resultChecker.model");

async function generatePins(req, res) {
  const quantity = Number(req.body?.quantity);
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 500) {
    return res.status(422).json({ success: false, code: "INVALID_QUANTITY", message: "quantity must be a whole number from 1 to 500." });
  }
  try {
    res.setHeader("Cache-Control", "no-store, private");
    const generated = await model.createPins({ quantity, adminId: req.user.id });
    return res.status(201).json({
      success: true,
      count: generated.pins.length,
      pins: generated.pins,
      message: "PINs generated and saved. You can view and print them from the admin PIN list.",
    });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, code: error.code, message: error.message });
    console.error("[resultChecker] generatePins:", error);
    return res.status(500).json({ success: false, message: "Unable to generate result checker PINs." });
  }
}

async function listPins(req, res) {
  try {
    res.setHeader("Cache-Control", "no-store, private");
    const data = await model.listPins(req.query);
    return res.json({ success: true, ...data });
  } catch (error) {
    console.error("[resultChecker] listPins:", error);
    return res.status(500).json({ success: false, message: "Unable to load result checker PINs." });
  }
}

async function getPeriods(_req, res) {
  try {
    const periods = await model.getPeriods();
    return res.json({ success: true, ...periods });
  } catch (error) {
    console.error("[resultChecker] getPeriods:", error);
    return res.status(500).json({ success: false, message: "Unable to load academic sessions and terms." });
  }
}

async function revokePin(req, res) {
  const pinId = Number(req.params.pinId);
  if (!Number.isSafeInteger(pinId) || pinId < 1) {
    return res.status(422).json({ success: false, code: "INVALID_PIN_ID", message: "A valid PIN ID is required." });
  }
  try {
    const pin = await model.revokePin(pinId);
    return res.json({ success: true, pin, message: "PIN reset and available for assignment again." });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, code: error.code, message: error.message });
    console.error("[resultChecker] revokePin:", error);
    return res.status(500).json({ success: false, message: "Unable to revoke result checker PIN." });
  }
}

async function checkPin(req, res) {
  res.setHeader("Cache-Control", "no-store, private");
  const admissionNumber = typeof req.body?.admissionNumber === "string" ? req.body.admissionNumber.trim() : "";
  const pin = typeof req.body?.pin === "string" ? req.body.pin.trim() : "";
  const sessionId = Number(req.body?.sessionId);
  const termId = Number(req.body?.termId);
  const errors = {};
  if (typeof req.body?.admissionNumber !== "string" || !admissionNumber) {
    errors.admissionNumber = "Enter the student's admission number.";
  } else if (admissionNumber.length > 50) {
    errors.admissionNumber = "Admission number must be 50 characters or fewer.";
  }
  if (typeof req.body?.pin !== "string" || !pin) {
    errors.pin = "Enter the result checker PIN.";
  } else if (!(/^(?:PSS-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}|PSS-[a-f0-9]{32})$/i.test(pin))) {
    errors.pin = "Enter a valid PSS PIN in the format PSS-XXXX-XXXX-XXXX.";
  }
  if (!Number.isSafeInteger(sessionId) || sessionId < 1) {
    errors.sessionId = "Select a valid academic session.";
  }
  if (!Number.isSafeInteger(termId) || termId < 1) {
    errors.termId = "Select a valid academic term.";
  }
  if (Object.keys(errors).length) {
    return res.status(422).json({
      success: false,
      code: "INVALID_CHECK_DETAILS",
      message: "Please correct the fields marked below.",
      errors,
    });
  }
  try {
    const data = await model.checkPin({ admissionNumber, pin, sessionId, termId });
    return res.json({ success: true, ...data });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, code: error.code, message: error.message });
    if (error.message === "Queue limit reached.") {
      res.setHeader("Retry-After", "5");
      return res.status(503).json({ success: false, code: "RESULT_CHECKER_BUSY", message: "Result checking is busy right now. Please retry in a few seconds." });
    }
    console.error("[resultChecker] checkPin:", error);
    return res.status(500).json({ success: false, message: "Unable to check the result." });
  }
}

module.exports = { generatePins, listPins, getPeriods, revokePin, checkPin };
