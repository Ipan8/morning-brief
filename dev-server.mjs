// Local dev server — serves the static site + routes /api/brief and /api/rollup
// to the real Netlify Functions (imported directly). No Netlify account needed.
// Env for the gateway stub: OPENAI_API_KEY=dummy OPENAI_BASE_URL=http://127.0.0.1:8788/v1
// Usage: node dev-server.mjs [port]   (default 8888)
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";

const root = new URL(".", import.meta.url).pathname;
const port = Number(process.argv[2] || 8888);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
};

const brief = (await import("./netlify/functions/brief.js")).default;
const rollup = (await import("./netlify/functions/rollup.js")).default;
const handlers = { "/api/brief": brief, "/api/rollup": rollup };

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    if (handlers[url.pathname]) {
      const body = await new Promise((resolve) => {
        const chunks = [];
        req.on("data", (c) => chunks.push(c));
        req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      });
      const request = new Request(url.toString(), {
        method: req.method,
        headers: { "content-type": req.headers["content-type"] || "application/json" },
        body: body || null,
      });
      const response = await handlers[url.pathname](request);
      res.writeHead(response.status, { "content-type": "application/json" });
      res.end(await response.text());
      return;
    }

    let path = url.pathname === "/" ? "/index.html" : url.pathname;
    const file = normalize(join(root, decodeURIComponent(path)));
    if (!file.startsWith(root)) { res.writeHead(403); res.end("forbidden"); return; }
    const data = await readFile(file);
    res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
    res.end(data);
  } catch (err) {
    if (err?.code === "ENOENT") { res.writeHead(404); res.end("not found"); return; }
    console.error(err);
    res.writeHead(500); res.end("server error");
  }
});

server.listen(port, () => console.log(`Morning Brief dev server: http://127.0.0.1:${port}`));
