const adminModel = require("../admin/admin.model")

const getAdminDashboard = async (req, res) => {

    try {
        const adminId = req.user.id
        const admin = await adminModel.getAdminById(adminId)

        if (!admin) {
            return res.status(404).json({
                success: false,
                statusCode: 404,
                title: "Admin Not Found",
                message: "We could not find this admin record.",
            });
        }

        res.json({
            success: true,
            pageTitle: "Admin Dashboard",
            user: admin,
            role: "Admin",
        })
    } catch (err) {
        console.error("[adminController] Error in getAdminDashboard:", err);
        res.status(500).json({
            success: false,
            statusCode: 500,
            title: "Something Went Wrong",
            message: "We encountered an error loading your dashboard data.",
        });
    }
}

const changeAdminPassword = async (req, res) => {
    const { currentPassword, newPassword } = req.body || {};
    const errors = {};
    if (typeof currentPassword !== "string" || !currentPassword) {
        errors.currentPassword = "Enter your current password.";
    } else if (currentPassword.length > 128) {
        errors.currentPassword = "Current password must be 128 characters or fewer.";
    }
    if (typeof newPassword !== "string" || newPassword.length < 8 || newPassword.length > 128) {
        errors.newPassword = "New password must be between 8 and 128 characters.";
    }
    if (Object.keys(errors).length) {
        return res.status(422).json({
            success: false,
            code: "INVALID_PASSWORD",
            message: "Please correct the password fields.",
            errors,
        });
    }

    try {
        const result = await adminModel.changeAdminPassword(req.user.id, currentPassword, newPassword);
        if (result.outcome === "not_found") {
            return res.status(404).json({ success: false, code: "ADMIN_NOT_FOUND", message: "Admin account not found." });
        }
        if (result.outcome === "incorrect_current_password") {
            return res.status(401).json({ success: false, code: "INCORRECT_CURRENT_PASSWORD", message: "The current password is incorrect." });
        }
        if (result.outcome === "same_password") {
            return res.status(422).json({ success: false, code: "PASSWORD_UNCHANGED", message: "Choose a new password different from your current password." });
        }
        if (result.outcome === "concurrent_change") {
            return res.status(409).json({ success: false, code: "PASSWORD_CHANGED_CONCURRENTLY", message: "The password changed in another request. Sign in again and retry." });
        }
        return res.json({ success: true, message: "Admin password updated successfully." });
    } catch (error) {
        console.error("[adminController] Error changing admin password:", error);
        return res.status(500).json({ success: false, message: "Unable to update admin password." });
    }
};



module.exports = { getAdminDashboard, changeAdminPassword }
