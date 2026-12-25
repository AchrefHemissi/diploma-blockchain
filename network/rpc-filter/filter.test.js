// node --test network/rpc-filter/filter.test.js   (npm run test:filter)
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const http = require("node:http");
const { createFilter, loadConfig } = require("./filter.js");

function listen(server) { return new Promise((r) => server.listen(0, "127.0.0.1", () => r(server.address().port))); }
const close = (s) => new Promise((r) => { s.closeAllConnections?.(); s.close(r); });

async function setup(env = {}, { upstreamHandler } = {}) {
  const received = [];
  const upstream = http.createServer((req, res) => {
    let b = ""; req.on("data", (c) => (b += c));
    req.on("end", () => {
      received.push(JSON.parse(b));
      if (upstreamHandler) return upstreamHandler(req, res, b);
      const p = JSON.parse(b);
      const one = (i) => ({ jsonrpc: "2.0", id: i.id, result: "0x1" });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(Array.isArray(p) ? p.map(one) : one(p)));
    });
  });
  const upPort = await listen(upstream);
  const cfg = loadConfig({ UPSTREAM_URL: `http://127.0.0.1:${upPort}`, ...env });
  const lines = [];
  const filter = createFilter(cfg, (l) => lines.push(l));
  const port = await listen(filter);
  return { received, lines, port, stop: async () => { await close(filter); await close(upstream); } };
}

function call(port, { method = "POST", body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
    const req = http.request({ host: "127.0.0.1", port, path: "/", method, headers: { "Content-Type": "application/json", ...headers } }, (res) => {
      let t = ""; res.on("data", (c) => (t += c));
      res.on("end", () => { let json; try { json = JSON.parse(t); } catch {} resolve({ status: res.statusCode, headers: res.headers, json, text: t }); });
    });
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}
const rpc = (method, id = 1, params = []) => ({ jsonrpc: "2.0", id, method, params });

test("allowed method is forwarded and the upstream answer returned", async () => {
  const s = await setup();
  const r = await call(s.port, { body: rpc("eth_blockNumber") });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.json.result, "0x1");
  assert.strictEqual(s.received.length, 1);
  await s.stop();
});

test("forbidden methods get -32601 and never reach the upstream", async () => {
  const s = await setup();
  for (const m of ["eth_sendTransaction", "eth_sign", "admin_peers", "personal_unlockAccount", "miner_stop"]) {
    const r = await call(s.port, { body: rpc(m, 7) });
    assert.strictEqual(r.json.error.code, -32601, m);
    assert.strictEqual(r.json.id, 7);
  }
  assert.strictEqual(s.received.length, 0);
  await s.stop();
});

test("valid batch is forwarded as a batch", async () => {
  const s = await setup();
  const r = await call(s.port, { body: [rpc("eth_chainId", 1), rpc("eth_blockNumber", 2)] });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.json.length, 2);
  assert.strictEqual(s.received.length, 1);
  await s.stop();
});

test("a batch with one forbidden method is rejected as a whole and not forwarded", async () => {
  const s = await setup();
  const r = await call(s.port, { body: [rpc("eth_chainId", 1), rpc("eth_sendTransaction", 2), rpc("eth_blockNumber", 3)] });
  assert.strictEqual(r.json.length, 3);
  assert.ok(r.json.every((x) => x.error));
  assert.strictEqual(r.json[1].error.code, -32601);
  assert.strictEqual(s.received.length, 0);
  await s.stop();
});

test("batch larger than 20 items is refused", async () => {
  const s = await setup({ RATE_LIMIT_PER_MIN: "1000" });
  const r = await call(s.port, { body: Array.from({ length: 21 }, (_, i) => rpc("eth_chainId", i)) });
  assert.strictEqual(r.status, 400);
  assert.strictEqual(s.received.length, 0);
  await s.stop();
});

test("oversized body returns 413 and is not forwarded", async () => {
  const s = await setup();
  const r = await call(s.port, { body: JSON.stringify(rpc("eth_call", 1, ["x".repeat(70 * 1024)])) });
  assert.strictEqual(r.status, 413);
  assert.strictEqual(s.received.length, 0);
  await s.stop();
});

test("invalid JSON returns -32700", async () => {
  const s = await setup();
  const r = await call(s.port, { body: "{not json" });
  assert.strictEqual(r.status, 400);
  assert.strictEqual(r.json.error.code, -32700);
  assert.strictEqual(s.received.length, 0);
  await s.stop();
});

test("rate limit: 429 after the limit, each batch item counts", async () => {
  const s = await setup({ RATE_LIMIT_PER_MIN: "5" });
  assert.strictEqual((await call(s.port, { body: [rpc("eth_chainId", 1), rpc("eth_chainId", 2), rpc("eth_chainId", 3)] })).status, 200); // 3
  assert.strictEqual((await call(s.port, { body: rpc("eth_chainId") })).status, 200); // 4
  assert.strictEqual((await call(s.port, { body: rpc("eth_chainId") })).status, 200); // 5
  const r = await call(s.port, { body: rpc("eth_chainId") }); // 6
  assert.strictEqual(r.status, 429);
  assert.ok(r.headers["retry-after"]);
  assert.strictEqual(s.received.length, 3);
  await s.stop();
});

test("X-Forwarded-For is ignored by the rate limit", async () => {
  const s = await setup({ RATE_LIMIT_PER_MIN: "2" });
  await call(s.port, { body: rpc("eth_chainId"), headers: { "X-Forwarded-For": "1.1.1.1" } });
  await call(s.port, { body: rpc("eth_chainId"), headers: { "X-Forwarded-For": "2.2.2.2" } });
  const r = await call(s.port, { body: rpc("eth_chainId"), headers: { "X-Forwarded-For": "3.3.3.3" } });
  assert.strictEqual(r.status, 429);
  await s.stop();
});

test("CORS preflight answers 204 with CORS headers", async () => {
  const s = await setup({ CORS_ORIGIN: "https://verify.example" });
  const r = await call(s.port, { method: "OPTIONS", headers: { Origin: "https://verify.example" } });
  assert.strictEqual(r.status, 204);
  assert.strictEqual(r.headers["access-control-allow-origin"], "https://verify.example");
  assert.match(r.headers["access-control-allow-methods"], /POST/);
  assert.strictEqual(s.received.length, 0);
  await s.stop();
});

test("other HTTP methods are refused", async () => {
  const s = await setup();
  assert.strictEqual((await call(s.port, { method: "GET" })).status, 405);
  await s.stop();
});

test("upstream down: generic error that does not reveal the upstream URL", async () => {
  const cfg = loadConfig({ UPSTREAM_URL: "http://127.0.0.1:1" });
  const filter = createFilter(cfg, () => {});
  const port = await listen(filter);
  const r = await call(port, { body: rpc("eth_blockNumber", 3) });
  assert.strictEqual(r.status, 502);
  assert.strictEqual(r.json.error.message, "upstream unavailable");
  assert.ok(!r.text.includes("127.0.0.1"));
  await close(filter);
});

test("upstream timeout returns the same generic error", async () => {
  const s = await setup({ UPSTREAM_TIMEOUT_MS: "200" }, { upstreamHandler: () => {} }); // never answers
  const r = await call(s.port, { body: rpc("eth_blockNumber") });
  assert.strictEqual(r.status, 502);
  assert.strictEqual(r.json.error.message, "upstream unavailable");
  await s.stop();
});

test("logs contain the method, status and IP but not the parameters", async () => {
  const s = await setup();
  await call(s.port, { body: rpc("eth_call", 1, [{ to: "0xSECRETPARAM" }, "latest"]) });
  assert.ok(s.lines.some((l) => l.includes("eth_call") && l.includes("200") && l.includes("127.0.0.1")));
  assert.ok(!s.lines.join("\n").includes("SECRETPARAM"));
  await s.stop();
});

test("loadConfig requires UPSTREAM_URL", () => {
  assert.throws(() => loadConfig({}), /UPSTREAM_URL/);
});

// --- bypass: extra or differently-cased keys (Geth's Go JSON decoder is case-insensitive) ---
const KEYS = (o) => Object.keys(o).sort().join(",");

test("single call: extra keys (Method, PARAMS, to...) never reach the upstream", async () => {
  const s = await setup();
  const r = await call(s.port, { body: '{"jsonrpc":"2.0","id":1,"method":"eth_call","Method":"eth_sendTransaction","PARAMS":[1],"from":"0x1","params":[]}' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(s.received.length, 1);
  assert.deepStrictEqual(s.received[0], { jsonrpc: "2.0", id: 1, method: "eth_call", params: [] });
  assert.strictEqual(KEYS(s.received[0]), "id,jsonrpc,method,params");
  await s.stop();
});

test("batch: extra keys are stripped from every item", async () => {
  const s = await setup();
  const r = await call(s.port, { body: '[{"jsonrpc":"2.0","id":1,"method":"eth_chainId","Method":"eth_sendTransaction","params":[]},{"jsonrpc":"2.0","id":"b","method":"eth_blockNumber","METHOD":"admin_peers","extra":true}]' });
  assert.strictEqual(r.json.length, 2);
  assert.strictEqual(s.received.length, 1);
  for (const item of s.received[0]) assert.strictEqual(KEYS(item), "id,jsonrpc,method,params");
  assert.deepStrictEqual(s.received[0][1], { jsonrpc: "2.0", id: "b", method: "eth_blockNumber", params: [] });
  await s.stop();
});

test("duplicate 'method' keys: only the parsed value is forwarded, once", async () => {
  const s = await setup();
  await call(s.port, { body: '{"jsonrpc":"2.0","id":1,"method":"eth_sendTransaction","method":"eth_chainId","params":[]}' });
  assert.strictEqual(s.received.length, 1);
  assert.strictEqual(JSON.stringify(s.received[0]), '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}');
  await s.stop();
});

test("a forbidden method is still refused when an allowed one is hidden in another key", async () => {
  const s = await setup();
  const r = await call(s.port, { body: '{"jsonrpc":"2.0","id":1,"method":"eth_sendTransaction","Method":"eth_call","params":[]}' });
  assert.strictEqual(r.json.error.code, -32601);
  assert.strictEqual(s.received.length, 0);
  await s.stop();
});

test("params that is not an array, or an id that is not string/number/null, gives -32600 (not forwarded)", async () => {
  const s = await setup();
  for (const body of [
    { jsonrpc: "2.0", id: 1, method: "eth_call", params: { to: "0x1" } },
    { jsonrpc: "2.0", id: 1, method: "eth_call", params: "x" },
    { jsonrpc: "2.0", id: { a: 1 }, method: "eth_call", params: [] },
    { jsonrpc: "2.0", id: [1], method: "eth_call", params: [] },
    { jsonrpc: "2.0", id: true, method: "eth_call", params: [] },
    { jsonrpc: "2.0", method: "eth_call", params: [] }, // no id
  ]) {
    const r = await call(s.port, { body });
    assert.strictEqual(r.json.error.code, -32600, JSON.stringify(body));
  }
  const b = await call(s.port, { body: [rpc("eth_chainId", 1), { jsonrpc: "2.0", id: 2, method: "eth_call", params: 5 }] });
  assert.ok(b.json.every((x) => x.error));
  assert.strictEqual(s.received.length, 0);
  await s.stop();
});

test("null id and missing params are accepted; params defaults to []", async () => {
  const s = await setup();
  const r = await call(s.port, { body: { jsonrpc: "2.0", id: null, method: "eth_chainId" } });
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(s.received[0], { jsonrpc: "2.0", id: null, method: "eth_chainId", params: [] });
  await s.stop();
});

// --- ALLOWED_CALL_TO: eth_call restricted to the registry (security review)
const REG = "0x5FbDB2315678afecb367f032d93F642f64180aa3";
const OTHER = "0x0000000000000000000000000000000000000001";

test("without ALLOWED_CALL_TO, eth_call params are forwarded unchanged", async () => {
  const s = await setup();
  await call(s.port, { body: rpc("eth_call", 1, [{ data: "0x00" }, "latest", { [OTHER]: { code: "0x00" } }]) });
  assert.strictEqual(s.received.length, 1);
  assert.strictEqual(s.received[0].params.length, 3);
  await s.stop();
});

test("ALLOWED_CALL_TO: a call to the registry is forwarded with only to and data", async () => {
  const s = await setup({ ALLOWED_CALL_TO: REG });
  const r = await call(s.port, { body: rpc("eth_call", 1, [{ to: REG.toLowerCase(), data: "0xabcd", from: OTHER, gas: "0x1", To: OTHER }, "latest"]) });
  assert.strictEqual(r.json.result, "0x1");
  assert.deepStrictEqual(s.received[0].params, [{ to: REG.toLowerCase(), data: "0xabcd" }, "latest"]);
  const r2 = await call(s.port, { body: rpc("eth_call", 2, [{ to: REG, input: "0x12" }]) });
  assert.strictEqual(r2.json.result, "0x1");
  assert.deepStrictEqual(s.received[1].params, [{ to: REG, data: "0x12" }]);
  await s.stop();
});

test("ALLOWED_CALL_TO: other targets, no target, state overrides and bad data get -32602 and are not forwarded", async () => {
  const s = await setup({ ALLOWED_CALL_TO: REG });
  for (const params of [
    [{ to: OTHER, data: "0x" }],                                   // another contract
    [{ data: "0x6000" }],                                          // no "to": arbitrary init code
    [{ to: REG, data: "0x" }, "latest", { [REG]: { code: "0x00" } }], // state override
    [{ to: REG, data: "not hex" }],
    [{ to: REG, data: "0x" }, { blockNumber: "0x1" }],
    [],
    ["0x00"],
  ]) {
    const r = await call(s.port, { body: rpc("eth_call", 9, params) });
    assert.strictEqual(r.json.error.code, -32602, JSON.stringify(params));
    assert.strictEqual(r.json.id, 9);
  }
  const b = await call(s.port, { body: [rpc("eth_chainId", 1), rpc("eth_call", 2, [{ to: OTHER, data: "0x" }])] });
  assert.ok(b.json.every((x) => x.error));
  assert.strictEqual(s.received.length, 0);
  await s.stop();
});

test("ALLOWED_CALL_TO: other allowed methods are not affected", async () => {
  const s = await setup({ ALLOWED_CALL_TO: REG });
  const r = await call(s.port, { body: rpc("eth_blockNumber") });
  assert.strictEqual(r.json.result, "0x1");
  await s.stop();
});

test("loadConfig rejects an ALLOWED_CALL_TO entry that is not an address", () => {
  assert.throws(() => loadConfig({ UPSTREAM_URL: "http://x:1", ALLOWED_CALL_TO: "0x123" }), /not an address/);
  assert.strictEqual(loadConfig({ UPSTREAM_URL: "http://x:1", ALLOWED_CALL_TO: " " }).callTo, null);
});
