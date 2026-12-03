const express = require("express");
const { rateLimit } = require("express-rate-limit");
const controller = require("./results.controller");
const { requireAuth } = require("../../middlewares/verifyToken");
const verifyRole = require("../../middlewares/verifyRole");
const { requireResultsTeacher, requireOwnResultsClass } = require("../../middlewares/requireResultsTeacher");

const router = express.Router();
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 500,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, statusCode: 429, code: "TOO_MANY_LOGIN_ATTEMPTS", message: "Too many login attempts. Try again later." },
});

for (const prefix of ["/results", "/api-proxy/results"]) {
  router.get(`${prefix}/classes`, controller.listClasses);
  router.post(`${prefix}/auth/login`, loginLimiter, controller.login);
  router.get(`${prefix}/auth/me`, requireResultsTeacher, controller.me);
  router.post(`${prefix}/auth/logout`, requireResultsTeacher, controller.logout);

  router.get(`${prefix}/classes/:classId/students`, requireResultsTeacher, requireOwnResultsClass, controller.listStudents);
  router.get(`${prefix}/classes/:classId/subjects`, requireResultsTeacher, requireOwnResultsClass, controller.listSubjects);
  router.post(`${prefix}/classes/:classId/students/:studentId/passport`, requireResultsTeacher, requireOwnResultsClass, controller.handlePassportUpload, controller.uploadPassport);
  router.get(`${prefix}/classes/:classId/students/:studentId/scores`, requireResultsTeacher, requireOwnResultsClass, controller.getScores);
  router.put(`${prefix}/classes/:classId/students/:studentId/scores`, requireResultsTeacher, requireOwnResultsClass, controller.saveScores);
  router.get(`${prefix}/classes/:classId/standings`, requireResultsTeacher, requireOwnResultsClass, controller.standings);
  router.get(`${prefix}/classes/:classId/students/:studentId/results`, requireResultsTeacher, requireOwnResultsClass, controller.studentResults);
}

router.put("/results/admin/active-period", requireAuth, verifyRole("admin"), controller.setActivePeriod);
router.put("/api-proxy/results/admin/active-period", requireAuth, verifyRole("admin"), controller.setActivePeriod);
router.patch("/admin/results/classes/:classId/students/:studentId/report-card", requireAuth, verifyRole("admin"), controller.updateReportCardDetails);
router.patch("/api-proxy/admin/results/classes/:classId/students/:studentId/report-card", requireAuth, verifyRole("admin"), controller.updateReportCardDetails);
router.get("/admin/results/active-period", requireAuth, verifyRole("admin"), controller.getAdminActivePeriod);
router.get("/api-proxy/admin/results/active-period", requireAuth, verifyRole("admin"), controller.getAdminActivePeriod);
router.get("/api-proxy/results/admin/active-period", requireAuth, verifyRole("admin"), controller.getAdminActivePeriod);
router.get("/admin/results/resumption-date", requireAuth, verifyRole("admin"), controller.getResumptionDate);
router.put("/admin/results/resumption-date", requireAuth, verifyRole("admin"), controller.updateResumptionDate);
router.get("/api-proxy/admin/results/resumption-date", requireAuth, verifyRole("admin"), controller.getResumptionDate);
router.put("/api-proxy/admin/results/resumption-date", requireAuth, verifyRole("admin"), controller.updateResumptionDate);
router.get("/admin/results/sessions", requireAuth, verifyRole("admin"), controller.listAcademicSessions);
router.post("/admin/results/sessions", requireAuth, verifyRole("admin"), controller.createAcademicSession);
router.get("/api-proxy/admin/results/sessions", requireAuth, verifyRole("admin"), controller.listAcademicSessions);
router.post("/api-proxy/admin/results/sessions", requireAuth, verifyRole("admin"), controller.createAcademicSession);
router.get("/admin/results/terms", requireAuth, verifyRole("admin"), controller.listAcademicTerms);
router.post("/admin/results/terms", requireAuth, verifyRole("admin"), controller.createAcademicTerm);
router.get("/api-proxy/admin/results/terms", requireAuth, verifyRole("admin"), controller.listAcademicTerms);
router.post("/api-proxy/admin/results/terms", requireAuth, verifyRole("admin"), controller.createAcademicTerm);

module.exports = router;
