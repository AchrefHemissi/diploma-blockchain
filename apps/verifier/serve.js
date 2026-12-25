// Serves the verifier app (static files) on 127.0.0.1. Any static web server would do; this one has no
// dependency. The page itself talks only to the RPC filter of the chosen network.
//   npm run app:verifier            (after npm run build:apps)   ->  http://127.0.0.1:8090
const http = require("http");
const fs = require("fs");
const path = require("path");

const DIR = __dirname;
const PORT = Number(process.env.VERIFIER_PORT || 8090);
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };
const PUBLIC = new Set(["/index.html", "/style.css", "/dist/app.js", "/dist/config.js"]);

http
  .createServer((req, res) => {
    const url = new URL(req.url, "http://x").pathname;
    const file = url === "/" ? "/index.html" : url;
    if (req.method !== "GET" || !PUBLIC.has(file)) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      return res.end("not found");
    }
    fs.readFile(path.join(DIR, file), (err, data) => {
      if (err) {
        res.writeHead(404, { "Content-Type": "text/plain" });
        return res.end(file.startsWith("/dist/") ? "not built: run npm run build:apps" : "not found");
      }
      res.writeHead(200, { "Content-Type": TYPES[path.extname(file)], "X-Content-Type-Options": "nosniff" });
      res.end(data);
    });
  })
  .listen(PORT, "127.0.0.1", () => console.log(`Verifier app: http://127.0.0.1:${PORT}`));
