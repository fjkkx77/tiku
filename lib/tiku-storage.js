const crypto = require("node:crypto");

const origins = ["https://fjkkx77.github.io"].concat(
  String(process.env.SYNC_EXTRA_ORIGINS || "").split(",").filter(Boolean)
);

function creds() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url: url.replace(/\/+$/, ""), token } : null;
}

async function redis(command) {
  const { url, token } = creds();
  const response = await fetch(url, {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify(command)
  });
  if (!response.ok) throw new Error("存储服务返回 " + response.status);
  const data = await response.json();
  if (data.error) throw new Error("存储服务未能完成操作");
  return data.result;
}

function keyOf(code) {
  return "tiku:" + crypto.createHash("sha256").update("tkv1|" + code).digest("hex").slice(0, 40);
}

function cleanCode(value) {
  const code = String(value == null ? "" : value).trim();
  return /^[A-Za-z0-9_-]{8,64}$/.test(code) ? code : null;
}

function cors(req, res) {
  const origin = req.headers && req.headers.origin;
  if (origin && origins.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.setHeader("Access-Control-Max-Age", "86400");
  }
  res.setHeader("Vary", "Origin");
}

function send(res, status, body) {
  res.status(status);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

module.exports = { creds, redis, keyOf, cleanCode, cors, send };
