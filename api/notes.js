const { creds, redis, keyOf, cleanCode, cors, send } = require("../lib/tiku-storage");

// 每条笔记独立版本，图文一次写入。删除只留下版本，防止旧设备把笔记传回来。
const SAVE_NOTE = [
  "local old = redis.call('HGET', KEYS[1], ARGV[1])",
  "local version = 0",
  "if old then",
  "  version = tonumber(string.match(old, '^{\"version\":(%d+)'))",
  "  if string.match(old, '^{\"version\":%d+,\"op\":\"([^\"]+)\"') == ARGV[3] then return {1, old} end",
  "end",
  "if version ~= tonumber(ARGV[2]) then return {0, old or ''} end",
  "redis.call('HSET', KEYS[1], ARGV[1], ARGV[4])",
  "return {1, ARGV[4]}"
].join("\n");

const questionPattern = /^[a-z0-9_-]{1,40}(\.[a-z0-9_-]{1,24}){3}$/;
const validId = value => typeof value === "string" &&
  /^[a-z0-9_-]{1,40}(\.[a-z0-9_-]{1,24}){3}(~[a-f0-9]{32})?$/.test(value);
const empty = { version: 0, blocks: [] };
const imagePattern = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
const maxImageLength = 320 * 1024;
const maxExcerptMarkup = 192 * 1024;

function cleanBlocks(blocks) {
  if (!Array.isArray(blocks) || blocks.length > 16008) return null;
  let images = 0, characters = 0, markup = 0;
  const clean = [];
  for (const block of blocks) {
    if (!block || typeof block.value !== "string") return null;
    if (block.type === "image" && ++images <= 8 && block.value.length <= maxImageLength && imagePattern.test(block.value)) {
      clean.push({ type: "image", value: block.value });
    } else if ((block.type === "text" || block.type === "quote") && block.value.trim() && (characters += block.value.length) <= 16000) {
      const entry = { type: block.type, value: block.value };
      if (block.html !== undefined) {
        if (block.type !== "quote" || typeof block.html !== "string" || (markup += block.html.length) > maxExcerptMarkup) return null;
        entry.html = block.html;
      }
      clean.push(entry);
    } else return null;
  }
  return clean;
}

module.exports = async function handleNotes(req, res) {
  cors(req, res);
  if (req.method === "OPTIONS") { res.status(204); return res.end(); }
  if (req.method === "GET") return send(res, 200, { ok: true, configured: Boolean(creds()) });
  if (req.method !== "POST") return send(res, 405, { ok: false, error: "请求方式有误" });
  if (!creds()) return send(res, 503, { ok: false, error: "笔记同步暂时不可用" });
  try {
    const raw = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : req.body;
    let body;
    try { body = typeof raw === "string" ? JSON.parse(raw) : raw; }
    catch { return send(res, 400, { ok: false, error: "笔记格式有误" }); }
    const code = cleanCode(body?.code);
    if (!code) return send(res, 400, { ok: false, error: "请检查同步码" });
    const key = keyOf(code) + ":notes";
    if (body.action === "list") {
      const { questionId, includeEntries } = body;
      if (questionId !== undefined && (typeof questionId !== "string" || !questionPattern.test(questionId))) {
        return send(res, 400, { ok: false, error: "题目标识无效" });
      }
      const ids = await redis(["HKEYS", key]);
      return send(res, 200, { ok: true, ids: ids.filter(id => {
        if (!validId(id)) return false;
        if (questionId) return id === questionId || id.startsWith(questionId + "~");
        return includeEntries === true || questionPattern.test(id);
      }) });
    }
    const { id, version, op } = body;
    if (!validId(id)) return send(res, 400, { ok: false, error: "题目标识无效" });
    if (body.action === "read") {
      const raw = await redis(["HGET", key, id]);
      return send(res, 200, { ok: true, note: raw ? JSON.parse(raw) : empty });
    }
    if (body.action !== "write" || !Number.isSafeInteger(version) || version < 0 ||
        typeof op !== "string" || !/^[a-f0-9-]{36}$/.test(op)) {
      return send(res, 400, { ok: false, error: "笔记请求有误" });
    }
    const blocks = cleanBlocks(body.blocks);
    if (!blocks) return send(res, 400, { ok: false, error: "笔记内容超过限制或格式不支持" });
    const now = Date.now();
    const updatedAt = Number.isSafeInteger(body.updatedAt) && body.updatedAt > 0 ? Math.min(now, body.updatedAt) : now;
    const createdAt = Number.isSafeInteger(body.createdAt) && body.createdAt > 0 ? Math.min(updatedAt, body.createdAt) : updatedAt;
    const value = JSON.stringify({ version: version + 1, op, updatedAt, createdAt, blocks,
      pinned: Boolean(blocks.length && body.pinned === true) });
    const [saved, current] = await redis(["EVAL", SAVE_NOTE, "1", key, id, String(version), op, value]);
    const note = current ? JSON.parse(current) : empty;
    return send(res, Number(saved) === 1 ? 200 : 409, { ok: Number(saved) === 1, note });
  } catch {
    return send(res, 503, { ok: false, error: "笔记同步暂时不可用，稍后会重试" });
  }
};
