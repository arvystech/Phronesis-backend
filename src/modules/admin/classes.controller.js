const classesModel = require("./classes.model");

async function listClasses(_req, res) {
  try {
    const classes = await classesModel.listClasses();
    return res.json({ success: true, classes });
  } catch (error) {
    console.error("[classesController] listClasses:", error);
    return res.status(500).json({ success: false, message: "Unable to load classes." });
  }
}

async function createClass(req, res) {
  const className = typeof req.body?.class_name === "string" ? req.body.class_name.trim() : "";
  const teacherId = Number(req.body?.teacher_id);
  if (!className || className.length > 50) {
    return res.status(422).json({ success: false, code: "INVALID_CLASS_NAME", message: "class_name is required and must be at most 50 characters." });
  }
  if (!Number.isSafeInteger(teacherId) || teacherId < 1) {
    return res.status(422).json({ success: false, code: "INVALID_TEACHER", message: "A valid teacher_id is required." });
  }

  try {
    const createdClass = await classesModel.createClass({ className, teacherId });
    return res.status(201).json({ success: true, class: createdClass });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ success: false, code: "CLASS_ALREADY_EXISTS", message: "A class with this name already exists." });
    }
    if (error.status) {
      return res.status(error.status).json({ success: false, code: error.code, message: error.message });
    }
    console.error("[classesController] createClass:", error);
    return res.status(500).json({ success: false, message: "Unable to create class." });
  }
}

async function updateClass(req, res) {
  const classId = Number(req.params.classId);
  if (!Number.isSafeInteger(classId) || classId < 1) {
    return res.status(422).json({ success: false, code: "INVALID_CLASS_ID", message: "A valid class ID is required." });
  }

  const body = req.body || {};
  const updates = {};
  const hasClassName = Object.prototype.hasOwnProperty.call(body, "class_name") || Object.prototype.hasOwnProperty.call(body, "className");
  const hasTeacherId = Object.prototype.hasOwnProperty.call(body, "teacher_id") || Object.prototype.hasOwnProperty.call(body, "teacherId");
  if (hasClassName) {
    const className = Object.prototype.hasOwnProperty.call(body, "class_name") ? body.class_name : body.className;
    if (typeof className !== "string" || !className.trim() || className.trim().length > 50) {
      return res.status(422).json({ success: false, code: "INVALID_CLASS_NAME", message: "class_name is required and must be at most 50 characters." });
    }
    updates.className = className.trim();
  }
  if (hasTeacherId) {
    const rawTeacherId = Object.prototype.hasOwnProperty.call(body, "teacher_id") ? body.teacher_id : body.teacherId;
    if (rawTeacherId === null) {
      updates.teacherId = null;
    } else {
      const teacherId = Number(rawTeacherId);
      if (!Number.isSafeInteger(teacherId) || teacherId < 1) {
        return res.status(422).json({ success: false, code: "INVALID_TEACHER", message: "teacher_id must be a valid staff ID or null." });
      }
      updates.teacherId = teacherId;
    }
  }
  if (!Object.keys(updates).length) {
    return res.status(422).json({ success: false, code: "NO_FIELDS_TO_UPDATE", message: "Provide class_name, teacher_id, or both." });
  }

  try {
    const updatedClass = await classesModel.updateClass(classId, updates);
    return res.json({ success: true, class: updatedClass, message: "Class details updated." });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ success: false, code: "CLASS_ALREADY_EXISTS", message: "A class with this name already exists." });
    }
    if (error.status) return res.status(error.status).json({ success: false, code: error.code, message: error.message });
    console.error("[classesController] updateClass:", error);
    return res.status(500).json({ success: false, message: "Unable to update class." });
  }
}

async function updateClassPassword(req, res) {
  const classId = Number(req.params.classId);
  const password = req.body?.password;
  if (!Number.isSafeInteger(classId) || classId < 1) {
    return res.status(422).json({ success: false, code: "INVALID_CLASS_ID", message: "A valid class ID is required." });
  }
  if (password !== null && (typeof password !== "string" || password.length < 8 || password.length > 128)) {
    return res.status(422).json({ success: false, code: "INVALID_PASSWORD", message: "password must be 8 to 128 characters, or null to clear it." });
  }

  try {
    const result = await classesModel.updateClassPassword(classId, password);
    return res.json({ success: true, class: result, message: password === null ? "Class password cleared." : "Class password updated." });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, code: error.code, message: error.message });
    if (error.code === "ER_BAD_FIELD_ERROR") {
      return res.status(409).json({ success: false, code: "CLASS_PASSWORD_MIGRATION_REQUIRED", message: "Apply the class password database migration before updating passwords." });
    }
    console.error("[classesController] updateClassPassword:", error);
    return res.status(500).json({ success: false, message: "Unable to update class password." });
  }
}

module.exports = { listClasses, createClass, updateClass, updateClassPassword };
