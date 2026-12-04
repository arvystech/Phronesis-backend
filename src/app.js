const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env") });
require("dotenv").config(); // fallback

const express = require("express");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const csurf = require("@dr.pogodin/csurf");
const csrf = typeof csurf === "function" ? csurf : (csurf && csurf.default ? csurf.default : csurf);

// Initialize Database Connection
require("./config/dbConnection");

// Import Feature Routes
const authRoutes = require("./modules/auth/auth.routes");
const studentRoutes = require("./modules/students/student.routes");
const adminRoutes = require("./modules/admin/admin.route")
const staffRoutes = require("./modules/staff/staff.route")
const cbtRoutes = require("./modules/cbt/cbt.routes")
const resultsRoutes = require("./modules/results/results.routes")
const resultCheckerRoutes = require("./modules/resultChecker/resultChecker.routes")
const crecheReportRoutes = require("./modules/crecheReports/crecheReports.routes")

const app = express();

// Set TRUST_PROXY_HOPS to the exact number of trusted reverse proxies in the
// deployed path so request IP-based limits see the originating client.
const trustedProxyHops = Number.parseInt(process.env.TRUST_PROXY_HOPS, 10);
if (Number.isSafeInteger(trustedProxyHops) && trustedProxyHops >= 0 && trustedProxyHops <= 5) {
  app.set("trust proxy", trustedProxyHops);
}

// Cross-Origin Resource Sharing (CORS) - Allow incoming requests specified origin
const allowedOrigins = [
  "https://portal.phronesis-sunesis.com.ng",
  "https://www.portal.phronesis-sunesis.com.ng",
  "http://127.0.0.1:5500",
];

app.use(
  cors({
    origin: allowedOrigins,
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "X-CSRF-Token",
      "CSRF-Token",
      "Idempotency-Key",
      "x-idempotency-key",
      "x-swagger-request",
      "X-Requested-With",
      "Accept",
      "Origin",
    ],
    exposedHeaders: [
      "X-CSRF-Token",
      "X-Refreshed-Token",
      "Idempotent-Replayed",
    ],
    optionsSuccessStatus: 204,
  })
);
// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// Serve uploaded media (profile pictures, etc.)
app.use("/uploads", express.static(path.join(__dirname, "../frontend/uploads")));

const swaggerUi = require("swagger-ui-express");
const { swaggerSpec, swaggerUiOptions } = require("./config/swagger");

// CSRF Protection (Cookie-based)
const csrfMiddleware = csrf({
  cookie: {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
  },
});

app.use((req, res, next) => {
  // The result checker authenticates with its admission number and PIN in the
  // request body; it does not use browser cookies or an authenticated session.
  const isPublicResultCheck = req.method === "POST"
    && ["/result-checker/check", "/api-proxy/result-checker/check"].includes(req.path);
  const isPublicCrecheReportSubmission = req.method === "POST"
    && ["/creche-reports", "/api-proxy/creche-reports"].includes(req.path);
  // Bypass CSRF for token-authenticated or otherwise non-cookie-authenticated requests.
  const isSwagger = req.path.startsWith("/api-docs") || req.headers["x-swagger-request"] === "true";
  const isBearerAuth = req.headers.authorization && req.headers.authorization.startsWith("Bearer ");

  if (isSwagger || isBearerAuth || isPublicResultCheck || isPublicCrecheReportSubmission) {
    return next();
  }

  csrfMiddleware(req, res, next);
});

// Swagger API Documentation
app.use("/api-docs", swaggerUi.serve, swaggerUi.setup(swaggerSpec, swaggerUiOptions));
app.get("/api-docs.json", (req, res) => {
  res.setHeader("Content-Type", "application/json");
  res.send(swaggerSpec);
});

// Expose CSRF token in response header / locals
app.use((req, res, next) => {
  const token = req.csrfToken ? req.csrfToken() : null;
  if (token) {
    res.setHeader("X-CSRF-Token", token);
    res.locals.csrfToken = token;
  }
  next();
});

// API Root / Health Check
app.get("/", (req, res) => {
  res.json({
    success: true,
    service: "PHRONESIS Academy API",
    version: "2.4.0",
    status: "online",
    timestamp: new Date().toISOString(),
    csrfToken: res.locals.csrfToken || null,
  });
});

// Admission Info API
app.get("/admission-info", (req, res) => {
  res.json({
    success: true,
    school: "PHRONESIS SUNESIS ACADEMY",
    admissions: {
      status: "Open for 2026/2027 Academic Session",
      levels: ["Junior Secondary School (JSS 1 - 3)", "Senior Secondary School (SSS 1 - 3)"],
      contact: {
        email: "admissions@phronesis.edu",
        phone: "+234 801 234 5678",
        office: "12 Academy Road, Phronesis City",
      },
    },
  });
});

// Mount Modular Feature Routes
app.use(authRoutes);
app.use(studentRoutes);
app.use(adminRoutes)
app.use(staffRoutes)
app.use(cbtRoutes)
app.use(resultsRoutes)
app.use(resultCheckerRoutes)
app.use(crecheReportRoutes)


// ─── 404 API Handler
app.use((req, res) => {
  res.status(404).json({
    success: false,
    statusCode: 404,
    title: "Endpoint Not Found",
    message: `The requested endpoint '${req.method} ${req.originalUrl}' does not exist on this API service.`,
  });
});

// ─── 500 / Global API Error Handler
app.use((err, req, res, next) => {
  if (err.code === "EBADCSRFTOKEN") {
    console.warn("[CSRF Error]", err.message, "IP:", req.ip, "URL:", req.originalUrl);
    return res.status(403).json({
      success: false,
      statusCode: 403,
      title: "Invalid Security Token",
      message: "Invalid or expired CSRF token.",
    });
  }

  console.error("[Global Error Handler]", err);
  const status = err.status || 500;
  res.status(status).json({
    success: false,
    statusCode: status,
    title: "Internal Server Error",
    message: err.message || "An unexpected server error occurred.",
  });
});

module.exports = app;
