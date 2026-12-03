const adminController = require("./admin.controller")
const { addStaff, getStaff, allStaffAttendance, getDetailById, getAttendanceById } = require("../staff/staff.controller")


// const {addStaff} require("")
const express = require("express");
const router = express.Router();
const verifyRole = require("../../middlewares/verifyRole");
const { requireAuth } = require("../../middlewares/verifyToken");
const idempotency = require("../../middlewares/idempotency");
const classesController = require("./classes.controller");
const studentsController = require("./students.controller");

router.use("/admin", requireAuth, verifyRole("admin"));
router.patch("/admin/profile/password", adminController.changeAdminPassword);
router.patch("/api-proxy/admin/profile/password", requireAuth, verifyRole("admin"), adminController.changeAdminPassword);

// Classes management endpoints for the admin dashboard.
router.get("/classes", requireAuth, verifyRole("admin"), classesController.listClasses);
router.post("/classes", requireAuth, verifyRole("admin"), idempotency(), classesController.createClass);
router.patch("/classes/:classId", requireAuth, verifyRole("admin"), classesController.updateClass);
router.patch("/classes/:classId/password", requireAuth, verifyRole("admin"), classesController.updateClassPassword);
router.get("/api-proxy/classes", requireAuth, verifyRole("admin"), classesController.listClasses);
router.post("/api-proxy/classes", requireAuth, verifyRole("admin"), idempotency(), classesController.createClass);
router.patch("/api-proxy/classes/:classId", requireAuth, verifyRole("admin"), classesController.updateClass);
router.patch("/api-proxy/classes/:classId/password", requireAuth, verifyRole("admin"), classesController.updateClassPassword);
router.patch("/admin/classes/:classId/password", classesController.updateClassPassword);
router.patch("/api-proxy/admin/classes/:classId/password", requireAuth, verifyRole("admin"), classesController.updateClassPassword);
router.get("/admin/cbt/classes", classesController.listClasses);
router.get("/api-proxy/admin/cbt/classes", requireAuth, verifyRole("admin"), classesController.listClasses);
router.patch("/admin/classes/:classId", classesController.updateClass);
router.patch("/api-proxy/admin/classes/:classId", requireAuth, verifyRole("admin"), classesController.updateClass);
const cbtController = require("../cbt/cbt.controller");
router.get("/subjects", requireAuth, verifyRole("admin"), cbtController.listSubjects);
router.post("/subjects", requireAuth, verifyRole("admin"), cbtController.createSubject);
router.put("/subjects/:subjectId/classes", requireAuth, verifyRole("admin"), cbtController.setSubjectClasses);
router.get("/api-proxy/subjects", requireAuth, verifyRole("admin"), cbtController.listSubjects);
router.post("/api-proxy/subjects", requireAuth, verifyRole("admin"), cbtController.createSubject);
router.put("/api-proxy/subjects/:subjectId/classes", requireAuth, verifyRole("admin"), cbtController.setSubjectClasses);

router.get("/admin/staff/:id", getDetailById);
router.get("/admin/staff/:id/attendance", getAttendanceById);
router.get("/admin/students", studentsController.listStudents);
router.post("/admin/students", idempotency(), studentsController.createStudent);
router.get("/admin/students/:studentId", studentsController.getStudent);
router.put("/admin/students/:studentId", studentsController.updateStudentDetails);
router.patch("/admin/students/:studentId", studentsController.updateStudentDetails);
router.patch("/admin/students/:studentId/class", studentsController.updateStudentClass);
router.delete("/admin/students/:studentId", studentsController.softDeleteStudent);
router.get("/api-proxy/admin/students", requireAuth, verifyRole("admin"), studentsController.listStudents);
router.post("/api-proxy/admin/students", requireAuth, verifyRole("admin"), idempotency(), studentsController.createStudent);
router.get("/api-proxy/admin/students/:studentId", requireAuth, verifyRole("admin"), studentsController.getStudent);
router.put("/api-proxy/admin/students/:studentId", requireAuth, verifyRole("admin"), studentsController.updateStudentDetails);
router.patch("/api-proxy/admin/students/:studentId", requireAuth, verifyRole("admin"), studentsController.updateStudentDetails);
router.patch("/api-proxy/admin/students/:studentId/class", requireAuth, verifyRole("admin"), studentsController.updateStudentClass);
router.delete("/api-proxy/admin/students/:studentId", requireAuth, verifyRole("admin"), studentsController.softDeleteStudent);

router.route("/admin/staff")
    .get(getStaff);

router
    .route("/admin/dashboard")
    .get(adminController.getAdminDashboard)

router
    .route("/admin/add-staff")
    .post(idempotency(), addStaff)

router
    .route("/admin/staff-attendance")
    .get(allStaffAttendance)


module.exports = router;
