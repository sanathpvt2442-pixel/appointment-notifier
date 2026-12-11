import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  createAppointmentService,
  ValidationError,
  NotFoundError
} from "./src/services/appointmentService.js";
import { createWsHub } from "./src/ws/wsHub.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon"
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 64 * 1024) {
        reject(new ValidationError("Request payload too large."));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new ValidationError("Invalid JSON request body."));
      }
    });
    req.on("error", reject);
  });
}

function serveFile(res, filePath) {
  fs.readFile(filePath, (err, content) => {
    if (err) {
      if (err.code === "ENOENT") {
        sendJson(res, 404, { error: "Resource not found." });
        return;
      }
      sendJson(res, 500, { error: "Failed to read static file." });
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "Cache-Control": ext === ".html" ? "no-store" : "public, max-age=300"
    });
    res.end(content);
  });
}

function resolveStaticPath(baseDir, requestPath) {
  const safeRelative = path.normalize(requestPath).replace(/^(\.\.(\/|\\|$))+/, "");
  const fullPath = path.resolve(baseDir, safeRelative);
  if (!fullPath.startsWith(path.resolve(baseDir))) {
    return null;
  }
  return fullPath;
}

export function createAppServer({
  dataPath = path.join(__dirname, "data"),
  schemaPath = path.join(__dirname, "schemas"),
  publicDir = path.join(__dirname, "public"),
  nodeModulesDir = path.join(__dirname, "node_modules")
} = {}) {
  const service = createAppointmentService({ dataPath, schemaPath });

  const wsHub = createWsHub({
    onClientConnected: (_client, send) => {
      send({
        type: "snapshot",
        event: "sync",
        ...service.getSnapshot(),
        clients: wsHub.getClientStats()
      });
      wsHub.broadcast({
        type: "clients",
        clients: wsHub.getClientStats()
      });
    },
    onClientMessage: (msg, _client, send) => {
      if (msg?.type === "sync") {
        send({
          type: "snapshot",
          event: "sync",
          ...service.getSnapshot(),
          clients: wsHub.getClientStats()
        });
      }
    }
  });

  function broadcastUpdate(event, appointment = null) {
    wsHub.broadcast({
      type: "snapshot",
      event,
      appointment,
      ...service.getSnapshot(),
      clients: wsHub.getClientStats()
    });
  }

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = decodeURIComponent(reqUrl.pathname);

    try {
      // --- API routes ---
      if (pathname === "/api/health" && req.method === "GET") {
        sendJson(res, 200, {
          ok: true,
          clients: wsHub.getClientStats(),
          serverTime: new Date().toISOString()
        });
        return;
      }

      if (pathname === "/api/appointments" && req.method === "GET") {
        sendJson(res, 200, {
          ...service.getSnapshot(),
          clients: wsHub.getClientStats()
        });
        return;
      }

      if (pathname === "/api/appointments" && req.method === "POST") {
        const body = await readJsonBody(req);
        const created = service.createAppointment({
          patientName: body.patientName,
          mobileNumber: body.mobileNumber
        });
        broadcastUpdate("registered", created);
        sendJson(res, 201, {
          appointment: created,
          ...service.getSnapshot()
        });
        return;
      }

      if (pathname === "/api/appointments/call-next" && req.method === "POST") {
        const called = service.callNextWaiting();
        broadcastUpdate("called", called);
        sendJson(res, 200, {
          appointment: called,
          ...service.getSnapshot()
        });
        return;
      }

      const callMatch = pathname.match(/^\/api\/appointments\/(\d+)\/call$/);
      if (callMatch && req.method === "POST") {
        const called = service.callAppointment(Number(callMatch[1]));
        broadcastUpdate("called", called);
        sendJson(res, 200, {
          appointment: called,
          ...service.getSnapshot()
        });
        return;
      }

      const statusMatch = pathname.match(/^\/api\/appointments\/(\d+)\/status$/);
      if (statusMatch && (req.method === "PATCH" || req.method === "PUT")) {
        const body = await readJsonBody(req);
        const updated = service.updateStatus(Number(statusMatch[1]), body.status);
        broadcastUpdate(updated.status === "Called" ? "called" : "status_updated", updated);
        sendJson(res, 200, {
          appointment: updated,
          ...service.getSnapshot()
        });
        return;
      }

      const itemMatch = pathname.match(/^\/api\/appointments\/(\d+)$/);
      if (itemMatch && req.method === "DELETE") {
        const deleted = service.deleteAppointment(Number(itemMatch[1]));
        broadcastUpdate("deleted", deleted);
        sendJson(res, 200, {
          appointment: deleted,
          ...service.getSnapshot()
        });
        return;
      }

      // --- Browser ESM packages for @keshavsoft/json-to-tag ---
      if (pathname.startsWith("/node_modules/")) {
        const allowedPrefixes = [
          "/node_modules/@keshavsoft/",
          "/node_modules/json-traversal/",
          "/node_modules/json-to-tag-validate/",
          "/node_modules/spec-repo/"
        ];
        if (!allowedPrefixes.some((prefix) => pathname.startsWith(prefix))) {
          sendJson(res, 403, { error: "Access denied." });
          return;
        }
        const rel = pathname.replace(/^\/node_modules\//, "");
        const resolved = resolveStaticPath(nodeModulesDir, rel);
        if (!resolved) {
          sendJson(res, 403, { error: "Invalid path." });
          return;
        }
        serveFile(res, resolved);
        return;
      }

      // --- HTML routes ---
      if (pathname === "/" || pathname === "/doctor" || pathname === "/doctor.html" || pathname === "/index.html") {
        serveFile(res, path.join(publicDir, "index.html"));
        return;
      }

      if (pathname === "/display" || pathname === "/display.html") {
        serveFile(res, path.join(publicDir, "display.html"));
        return;
      }

      // --- Static assets in /public ---
      const relAsset = pathname.replace(/^\/+/, "");
      const resolvedAsset = resolveStaticPath(publicDir, relAsset);
      if (!resolvedAsset) {
        sendJson(res, 403, { error: "Invalid path." });
        return;
      }
      serveFile(res, resolvedAsset);
    } catch (err) {
      const status = err.statusCode || 500;
      sendJson(res, status, { error: err.message || "Internal server error." });
    }
  });

  server.on("upgrade", (req, socket) => {
    const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    if (reqUrl.pathname !== "/ws") {
      socket.destroy();
      return;
    }
    wsHub.handleUpgrade(req, socket);
  });

  server.on("close", () => {
    wsHub.closeAll();
  });

  return { server, service, wsHub };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || "0.0.0.0";
  const { server } = createAppServer();
  server.listen(port, host, () => {
    console.log(`Appointment Notification System listening on http://localhost:${port}`);
    console.log(`  Doctor / Registration UI : http://localhost:${port}/`);
    console.log(`  Waiting Room Display UI  : http://localhost:${port}/display`);
  });
}
