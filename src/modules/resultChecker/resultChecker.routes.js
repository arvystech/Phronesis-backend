const express = require("express");
const { rateLimit } = require("express-rate-limit");
const controller = require("./resultChecker.controller");
const { requireAuth } = require("../../middlewares/verifyToken");
const verifyRole = require("../../middlewares/verifyRole");
const sharedRateLimitStore = require("../../config/resultCheckerRateLimitStore");

const router = express.Router();
const configuredCheckLimit = Number.parseInt(process.env.RESULT_CHECKER_RATE_LIMIT, 10);
const checkStore = sharedRateLimitStore.createStore("result-check:");
const pinGenerationStore = sharedRateLimitStore.createStore("pin-generation:");
const checkLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  // A higher IP allowance accommodates many students checking from one
  // school's shared network while retaining a ceiling against abusive bursts.
  limit: Number.isSafeInteger(configuredCheckLimit) ? Math.min(50000, Math.max(100, configuredCheckLimit)) : 10000,
  standardHeaders: true,
  legacyHeaders: false,
  ...(checkStore ? { store: checkStore } : {}),
  message: { success: false, code: "TOO_MANY_RESULT_CHECKS", message: "Too many result checks. Try again later." },
});
const pinGenerationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 3,
  standardHeaders: true,
  legacyHeaders: false,
  ...(pinGenerationStore ? { store: pinGenerationStore } : {}),
  message: { success: false, code: "TOO_MANY_PIN_BATCHES", message: "Too many PIN batches were requested. Try again later." },
});

router.post("/result-checker/check", checkLimiter, controller.checkPin);
router.post("/api-proxy/result-checker/check", checkLimiter, controller.checkPin);
router.get("/result-checker/periods", controller.getPeriods);
router.get("/api-proxy/result-checker/periods", controller.getPeriods);

router.post("/admin/result-checker/pins", requireAuth, verifyRole("admin"), controller.generatePins);
router.post("/api-proxy/admin/result-checker/pins", requireAuth, verifyRole("admin"), pinGenerationLimiter, controller.generatePins);

for (const prefix of ["/admin/result-checker", "/api-proxy/admin/result-checker"]) {
  router.get(`${prefix}/pins`, requireAuth, verifyRole("admin"), controller.listPins);
  router.patch(`${prefix}/pins/:pinId/revoke`, requireAuth, verifyRole("admin"), controller.revokePin);
}

module.exports = router;
