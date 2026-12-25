// Read-only JSON-RPC filter in front of the Verifier node (README §4.5). Node 20, built-in modules only.
// Only allow-listed methods are forwarded; everything else is answered here and never reaches Geth.
//
// Settings (environment):
//   UPSTREAM_URL         required, e.g. http://verifier:8545  (must be the Verifier, never a signer node)
//   PORT                 default 8080          HOST  default 0.0.0.0
//   ALLOWED_METHODS      comma list, default eth_call,eth_chainId,eth_blockNumber,net_version
//   RATE_LIMIT_PER_MIN   default 60 (JSON-RPC calls per client IP; each batch item counts)
//   CORS_ORIGIN          default * (the data is public and read-only)
//   UPSTREAM_TIMEOUT_MS  default 10000
//   ALLOWED_CALL_TO      optional comma list of contract addresses (the CertificateRegistry). When set,
//                        eth_call must target one of them, with only "to" and "data" and an optional block
//                        tag: no call without "to" (arbitrary code) and no state overrides.
"use strict";
const http = require("node:http");

const MAX_BODY = 64 * 1024;
const MAX_BATCH = 20;
const MAX_UPSTREAM_RESPONSE = 1024 * 1024;
const WINDOW_MS = 60_000;

function loadConfig(env = process.env) {
  if (!env.UPSTREAM_URL) throw new Error("UPSTREAM_URL is required");
  const upstream = new URL(env.UPSTREAM_URL);
  if (upstream.protocol !== "http:") throw new Error("UPSTREAM_URL must be http://");
  return {
    upstream,
    port: Number(env.PORT || 8080),
    host: env.HOST || "0.0.0.0",
    allowed: new Set((env.ALLOWED_METHODS || "eth_call,eth_chainId,eth_blockNumber,net_version").split(",").map((s) => s.trim()).filter(Boolean)),
    rateLimit: Number(env.RATE_LIMIT_PER_MIN || 60),
    corsOrigin: env.CORS_ORIGIN || "*",
    timeoutMs: Number(env.UPSTREAM_TIMEOUT_MS || 10_000),
    callTo: parseAddresses(env.ALLOWED_CALL_TO),
  };
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const HEX = /^0x([0-9a-fA-F]{2})*$/;

// Empty or unset means "no restriction on eth_call targets".
function parseAddresses(list) {
  const out = (list || "").split(",").map((s) => s.trim()).filter(Boolean);
  for (const a of out) if (!ADDRESS.test(a)) throw new Error(`ALLOWED_CALL_TO: not an address: ${a}`);
  return out.length ? new Set(out.map((a) => a.toLowerCase())) : null;
}

// Returns the rebuilt eth_call params, or null if the call is not allowed. Like the request itself,
// the call object is rebuilt with known keys only (Geth decodes keys case-insensitively).
function cleanCall(params, callTo) {
  if (params.length < 1 || params.length > 2) return null;
  const [c, block] = params;
  if (!c || typeof c !== "object" || Array.isArray(c)) return null;
  if (typeof c.to !== "string" || !callTo.has(c.to.toLowerCase())) return null;
  const data = c.data ?? c.input ?? "0x";
  if (typeof data !== "string" || !HEX.test(data)) return null;
  if (block !== undefined && typeof block !== "string") return null;
  return block === undefined ? [{ to: c.to, data }] : [{ to: c.to, data }, block];
}

const rpcError = (id, code, message) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
const safeName = (m) => (typeof m === "string" ? m.replace(/[^\w.]/g, "?").slice(0, 64) : "?");

function createFilter(cfg, log = (line) => console.log(line)) {
  const hits = new Map(); // ip -> { count, resetAt }

  function over(ip, add, now = Date.now()) {
    let e = hits.get(ip);
    if (!e || e.resetAt <= now) { e = { count: 0, resetAt: now + WINDOW_MS }; hits.set(ip, e); }
    e.count += add;
    return e.count > cfg.rateLimit ? Math.ceil((e.resetAt - now) / 1000) : 0;
  }
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [ip, e] of hits) if (e.resetAt <= now) hits.delete(ip);
  }, 10_000);
  sweep.unref();

  function send(res, status, body, extra = {}) {
    const text = body === undefined ? "" : JSON.stringify(body);
    res.writeHead(status, {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": cfg.corsOrigin,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "600",
      ...extra,
    });
    res.end(text);
  }

  function forward(payload, callback) {
    let finished = false;
    const cb = (...a) => { if (!finished) { finished = true; callback(...a); } };
    const body = JSON.stringify(payload);
    const u = cfg.upstream;
    const req = http.request(
      { hostname: u.hostname, port: u.port || 80, path: u.pathname || "/", method: "POST", timeout: cfg.timeoutMs,
        headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) } },
      (r) => {
        const chunks = []; let size = 0;
        r.on("data", (c) => { size += c.length; if (size > MAX_UPSTREAM_RESPONSE) { r.destroy(); cb(new Error("too large")); } else chunks.push(c); });
        r.on("end", () => { if (size <= MAX_UPSTREAM_RESPONSE) cb(null, r.statusCode, Buffer.concat(chunks).toString()); });
        r.on("error", cb);
      }
    );
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", cb);
    req.end(body);
  }

  return http.createServer((req, res) => {
    const ip = (req.socket.remoteAddress || "unknown").replace(/^::ffff:/, ""); // socket address only, never X-Forwarded-For
    const line = (what, status) => log(`${new Date().toISOString()} ${ip} ${req.method} ${what} -> ${status}`);

    if (req.method === "OPTIONS") { send(res, 204); return line("preflight", 204); }
    if (req.method !== "POST") { send(res, 405, rpcError(null, -32600, "POST only"), { Allow: "POST, OPTIONS" }); return line("-", 405); }
    if (req.url !== "/") { send(res, 404, rpcError(null, -32600, "not found")); return line("-", 404); }

    // Cheap check before reading the body: a client that is already over the limit is refused at once.
    const pre = over(ip, 0);
    if (pre) { send(res, 429, rpcError(null, -32005, "rate limit exceeded"), { "Retry-After": String(pre) }); return line("-", 429); }

    if (Number(req.headers["content-length"] || 0) > MAX_BODY) { send(res, 413, rpcError(null, -32600, "body too large")); req.resume(); return line("-", 413); }
    const chunks = []; let size = 0; let aborted = false;
    req.on("data", (c) => {
      if (aborted) return;
      size += c.length;
      if (size > MAX_BODY) { aborted = true; send(res, 413, rpcError(null, -32600, "body too large")); line("-", 413); req.destroy(); }
      else chunks.push(c);
    });
    req.on("end", () => {
      if (aborted) return;
      let payload;
      try { payload = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
      catch { send(res, 400, rpcError(null, -32700, "parse error")); return line("-", 400); }

      const isBatch = Array.isArray(payload);
      const items = isBatch ? payload : [payload];
      if (isBatch && (items.length === 0 || items.length > MAX_BATCH)) {
        send(res, 400, rpcError(null, -32600, `batch must have 1 to ${MAX_BATCH} items`)); return line("batch", 400);
      }
      const names = items.map((i) => (i && typeof i === "object" ? i.method : undefined));
      const tag = names.map(safeName).join(",");

      const retry = over(ip, items.length);
      if (retry) { send(res, 429, rpcError(null, -32005, "rate limit exceeded"), { "Retry-After": String(retry) }); return line(tag, 429); }

      // Validate every item and rebuild it: only jsonrpc, id, method and params are ever forwarded.
      // The client's own object is never sent on, because Go's JSON decoder in Geth matches keys
      // case-insensitively ("Method" would override "method").
      const verdict = items.map((i, k) => {
        if (!i || typeof i !== "object" || Array.isArray(i)) return "invalid";
        if (typeof names[k] !== "string") return "invalid";
        if (!cfg.allowed.has(names[k])) return "forbidden";
        if (!(typeof i.id === "string" || typeof i.id === "number" || i.id === null)) return "invalid";
        if (i.params !== undefined && !Array.isArray(i.params)) return "invalid";
        if (cfg.callTo && names[k] === "eth_call" && !cleanCall(i.params || [], cfg.callTo)) return "call";
        return "ok";
      });
      if (verdict.some((v) => v !== "ok")) {
        const out = items.map((i, k) => {
          const id = i && typeof i === "object" && !Array.isArray(i) && (typeof i.id === "string" || typeof i.id === "number") ? i.id : null;
          if (verdict[k] === "forbidden") return rpcError(id, -32601, "method not allowed");
          if (verdict[k] === "invalid") return rpcError(id, -32600, "invalid request");
          if (verdict[k] === "call") return rpcError(id, -32602, "eth_call target or parameters not allowed");
          return rpcError(id, -32600, "batch rejected: it contains a forbidden or invalid item");
        });
        send(res, 200, isBatch ? out : out[0]); return line(tag, 200);
      }
      const clean = items.map((i) => {
        const params = i.params === undefined ? [] : i.params;
        const callParams = cfg.callTo && i.method === "eth_call" ? cleanCall(params, cfg.callTo) : params;
        return { jsonrpc: "2.0", id: i.id, method: i.method, params: callParams };
      });
      payload = isBatch ? clean : clean[0];

      forward(payload, (err, status, text) => {
        if (err) {
          const ids = items.map((i) => i.id);
          const out = ids.map((id) => rpcError(id, -32000, "upstream unavailable"));
          send(res, 502, isBatch ? out : out[0]); return line(tag, 502);
        }
        res.writeHead(status, {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": cfg.corsOrigin,
        });
        res.end(text); line(tag, status);
      });
    });
    req.on("error", () => {});
  }).on("close", () => clearInterval(sweep));
}

module.exports = { createFilter, loadConfig };

if (require.main === module) {
  let cfg;
  try { cfg = loadConfig(); } catch (e) { console.error("config error:", e.message); process.exit(1); }
  createFilter(cfg).listen(cfg.port, cfg.host, () => console.log(`rpc-filter on ${cfg.host}:${cfg.port}, allowed: ${[...cfg.allowed].join(",")}, limit ${cfg.rateLimit}/min, eth_call to: ${cfg.callTo ? [...cfg.callTo].join(",") : "any"}`));
}
