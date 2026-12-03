const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env") });
require("dotenv").config(); // fallback

const resultCheckerRateLimitStore = require("./config/resultCheckerRateLimitStore");
const port = process.env.PORT || 3000;
if (require.main === module && process.env.NODE_ENV === "production" && !resultCheckerRateLimitStore.enabled) {
  console.error("[resultChecker] Refusing production startup: set RESULT_CHECKER_REDIS_URL so result-check limits are shared and survive restarts.");
  process.exit(1);
}

const app = require("./app");

let serverInstance = null;
if (require.main === module) {
  resultCheckerRateLimitStore.ready
    .then(() => {
      serverInstance = app.listen(port, () => {
        console.log(`PHRONESIS API backend running on port ${port}`);
      });
    })
    .catch((error) => {
      console.error("Unable to connect to the result checker rate-limit store:", error.message);
      process.exitCode = 1;
    });
}

module.exports = serverInstance || app;
