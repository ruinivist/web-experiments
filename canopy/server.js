const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const ROOT_DIR = path.resolve(__dirname);
const DEFAULT_PORT = 4173;
const HOST = process.env.HOST || "127.0.0.1";

const ROUTES = new Map([
  ["/", "summer.html"],
  ["/summer", "summer.html"],
  ["/overcast", "overcast.html"],
  ["/moonlit", "moonlit.html"],
  ["/snow", "snow.html"],
]);

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

function parsePort() {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    if ((args[i] === "--port" || args[i] === "-p") && args[i + 1]) {
      const parsed = Number(args[i + 1]);
      if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) return parsed;
    }
  }
  const envPort = Number(process.env.PORT);
  if (Number.isInteger(envPort) && envPort > 0 && envPort <= 65535) return envPort;
  return DEFAULT_PORT;
}

function normalizePath(rawUrl) {
  let pathname;
  try {
    const rawPath = (rawUrl || "/").split(/[?#]/, 1)[0];
    pathname = decodeURIComponent(rawPath);
  } catch {
    return null;
  }
  if (
    !pathname.startsWith("/") ||
    pathname.includes("\0") ||
    pathname.includes("\\") ||
    pathname.split("/").some((seg) => seg.startsWith("."))
  ) {
    return null;
  }
  return pathname;
}

function resolveTarget(pathname) {
  if (ROUTES.has(pathname)) {
    return path.join(ROOT_DIR, ROUTES.get(pathname));
  }
  const relPath = pathname.slice(1);
  if (!relPath || relPath.split("/").some((seg) => !seg)) {
    return null;
  }
  const candidate = path.resolve(ROOT_DIR, relPath);
  return candidate.startsWith(ROOT_DIR + path.sep) ? candidate : null;
}

function sendError(res, status, message, method) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(method === "HEAD" ? undefined : message);
}

const server = http.createServer((req, res) => {
  const method = req.method || "GET";
  if (method !== "GET" && method !== "HEAD") {
    return sendError(res, 405, "Method Not Allowed", method);
  }

  const pathname = normalizePath(req.url);
  if (!pathname) {
    return sendError(res, 400, "Bad Request", method);
  }

  if (pathname.length > 1 && pathname.endsWith("/")) {
    const trimmed = pathname.replace(/\/+$/, "");
    if (!trimmed) {
      return sendError(res, 400, "Bad Request", method);
    }
    if (ROUTES.has(trimmed)) {
      const qIdx = (req.url || "").indexOf("?");
      const location = qIdx >= 0 ? trimmed + req.url.slice(qIdx) : trimmed;
      res.writeHead(308, {
        Location: location,
        "Content-Type": "text/plain; charset=utf-8",
      });
      return res.end(method === "HEAD" ? undefined : `Redirecting to ${location}`);
    }
    return sendError(res, 404, "Not Found", method);
  }

  const filePath = resolveTarget(pathname);
  if (!filePath) {
    return sendError(res, 404, "Not Found", method);
  }

  fs.stat(filePath, (statErr, stat) => {
    if (statErr || !stat.isFile()) {
      return sendError(res, 404, "Not Found", method);
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";
    const cacheControl = ext === ".webp" || ext === ".png" || ext === ".jpg"
      ? "public, max-age=3600"
      : "no-cache";

    res.writeHead(200, {
      "Content-Type": contentType,
      "Content-Length": stat.size,
      "Cache-Control": cacheControl,
      "X-Content-Type-Options": "nosniff",
    });

    if (method === "HEAD") {
      return res.end();
    }

    const stream = fs.createReadStream(filePath);
    stream.on("error", () => {
      if (!res.headersSent) {
        sendError(res, 500, "Internal Server Error", method);
      } else {
        res.destroy();
      }
    });
    stream.pipe(res);
  });
});

const port = parsePort();
server.listen(port, HOST, () => {
  const baseUrl = `http://${HOST}:${port}`;
  console.log(`Canopy server running at ${baseUrl}`);
  console.log(`  ${baseUrl}/summer`);
  console.log(`  ${baseUrl}/overcast`);
  console.log(`  ${baseUrl}/moonlit`);
  console.log(`  ${baseUrl}/snow`);
});
