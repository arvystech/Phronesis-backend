const connection = require("../../config/dbConnection");
const bcrypt = require("bcrypt");

const SALT_ROUNDS = 12;

const createAdmin = async (email, password) => {
    const hashedPassword = await bcrypt.hash(password, SALT_ROUNDS);

    return new Promise((resolve, reject) => {
        connection.query(
            `INSERT INTO admin (email, password) VALUES (?, ?)`,
            [email, hashedPassword],
            (err, result) => {
                if (err) return reject(err);
                resolve(result);
            }
        );
    });
}

const getAdminById = async (adminId) => {
    try {
        const [rows] = await connection.query(`SELECT * FROM admin WHERE admin_id = ?`, [adminId])
        return rows[0] || null
    } catch (error) {
        console.error("[admin.model] Error in getAdminById:", error);
        return null;
    }
}

// For login: needs the hash, so only use this internally for auth
const getAdminByEmail = async (email) => {
    try {
        const [rows] = await connection.query(`SELECT * FROM admin WHERE email = ?`, [email])
        return rows[0] || null
    } catch (error) {
        console.error("[admin.model] Error in getAdminByEmail:", error);
        return null;
    }
}

const changeAdminPassword = async (adminId, currentPassword, newPassword) => {
    const [rows] = await connection.query(
        `SELECT password FROM admin WHERE admin_id = ? LIMIT 1`,
        [adminId]
    );
    const admin = rows[0];
    if (!admin) return { outcome: "not_found" };

    const currentMatches = await bcrypt.compare(currentPassword, admin.password);
    if (!currentMatches) return { outcome: "incorrect_current_password" };

    const samePassword = await bcrypt.compare(newPassword, admin.password);
    if (samePassword) return { outcome: "same_password" };

    const hashedPassword = await bcrypt.hash(newPassword, SALT_ROUNDS);
    const [result] = await connection.query(
        `UPDATE admin SET password = ? WHERE admin_id = ? AND password = ?`,
        [hashedPassword, adminId, admin.password]
    );
    if (!result.affectedRows) return { outcome: "concurrent_change" };
    return { outcome: "updated" };
}


module.exports = { createAdmin, getAdminById, getAdminByEmail, changeAdminPassword };
