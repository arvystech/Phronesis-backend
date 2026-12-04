const express = require("express");
const { rateLimit } = require("express-rate-limit");
const controller = require("./crecheReports.controller");
const sharedRateLimitStore = require("../../config/resultCheckerRateLimitStore");

const router = express.Router();
const configuredLimit = Number.parseInt(process.env.CRECHE_REPORT_RATE_LIMIT, 10);
const reportStore = sharedRateLimitStore.createStore("creche-report-submission:");
const submissionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: Number.isSafeInteger(configuredLimit) ? Math.min(500, Math.max(10, configuredLimit)) : 100,
  standardHeaders: true,
  legacyHeaders: false,
  ...(reportStore ? { store: reportStore } : {}),
  message: { success: false, code: "TOO_MANY_CRECHE_REPORTS", message: "Too many reports were submitted from this connection. Please try again later." },
});

router.post("/creche-reports", submissionLimiter, controller.createCrecheReport);
router.post("/api-proxy/creche-reports", submissionLimiter, controller.createCrecheReport);

module.exports = router;
