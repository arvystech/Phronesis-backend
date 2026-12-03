const redisUrl = process.env.RESULT_CHECKER_REDIS_URL;

let client = null;
let ready = Promise.resolve();

if (redisUrl) {
  const { createClient } = require("redis");
  client = createClient({ url: redisUrl });
  client.on("error", (error) => {
    console.error("[resultChecker] Redis rate-limit store error:", error.message);
  });
  ready = client.connect();
}

function createStore(prefix) {
  if (!client) return undefined;
  const { RedisStore } = require("rate-limit-redis");
  return new RedisStore({
    prefix: `phronesis:rl:${prefix}`,
    sendCommand: (...args) => client.sendCommand(args),
  });
}

module.exports = { createStore, ready, enabled: Boolean(redisUrl) };
