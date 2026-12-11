import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

import { createAppointmentService } from "../src/services/appointmentService.js";
import { createAppServer } from "../server.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_DIR = path.resolve(__dirname, "../schemas");

function createTempDataDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "apt-notifier-test-"));
}

function openTestWebSocket(port, query = "role=display&screen=TestScreen") {
  return new Promise((resolve, reject) => {
    const key = crypto.randomBytes(16).toString("base64");
    const socket = net.createConnection({ host: "127.0.0.1", port }, () => {
      socket.write(
        [
          `GET /ws?${query} HTTP/1.1`,
          `Host: 127.0.0.1:${port}`,
          "Upgrade: websocket",
          "Connection: Upgrade",
          `Sec-WebSocket-Key: ${key}`,
          "Sec-WebSocket-Version: 13",
          "\r\n"
        ].join("\r\n")
      );
    });

    let handshakeDone = false;
    let buffer = Buffer.alloc(0);
    const messages = [];
    const waiters = [];

    function dispatchMessage(msg) {
      if (waiters.length) {
        const next = waiters.shift();
        next(msg);
      } else {
        messages.push(msg);
      }
    }

    socket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (!handshakeDone) {
        const idx = buffer.indexOf("\r\n\r\n");
        if (idx === -1) return;
        const headerText = buffer.subarray(0, idx).toString("utf-8");
        assert.match(headerText, /101 Switching Protocols/);
        handshakeDone = true;
        buffer = buffer.subarray(idx + 4);
        resolve({
          socket,
          nextMessage: (predicate) =>
            new Promise((resMsg, rejMsg) => {
              const timer = setTimeout(() => rejMsg(new Error("Timed out waiting for WS message")), 3000);
              const check = (msg) => {
                if (!predicate || predicate(msg)) {
                  clearTimeout(timer);
                  resMsg(msg);
                } else {
                  waiters.push(check);
                }
              };
              while (messages.length) {
                const existing = messages.shift();
                if (!predicate || predicate(existing)) {
                  clearTimeout(timer);
                  resMsg(existing);
                  return;
                }
              }
              waiters.push(check);
            })
        });
      }

      while (handshakeDone && buffer.length >= 2) {
        const opcode = buffer[0] & 0x0f;
        let len = buffer[1] & 0x7f;
        let offset = 2;
        if (len === 126) {
          if (buffer.length < 4) break;
          len = buffer.readUInt16BE(2);
          offset = 4;
        } else if (len === 127) {
          if (buffer.length < 10) break;
          len = Number(buffer.readBigUInt64BE(2));
          offset = 10;
        }
        if (buffer.length < offset + len) break;
        const payload = buffer.subarray(offset, offset + len);
        buffer = buffer.subarray(offset + len);
        if (opcode === 0x1) {
          dispatchMessage(JSON.parse(payload.toString("utf-8")));
        }
      }
    });

    socket.on("error", reject);
  });
}

test("appointmentService persists JSON CRUD, status flow, and refresh recovery via @keshavsoft/kschema", () => {
  const dataDir = createTempDataDir();
  try {
    const service = createAppointmentService({ dataPath: dataDir, schemaPath: SCHEMA_DIR });

    assert.throws(() => service.createAppointment({ patientName: "A", mobileNumber: "9876543210" }));
    assert.throws(() => service.createAppointment({ patientName: "Aarav", mobileNumber: "123" }));

    const first = service.createAppointment({ patientName: "Aarav Sharma", mobileNumber: "9876543210" });
    const second = service.createAppointment({ patientName: "Diya Patel", mobileNumber: "9123456789" });

    assert.equal(first.appointmentNumber, "APT-001");
    assert.equal(first.status, "Waiting");
    assert.equal(second.appointmentNumber, "APT-002");

    const called = service.callAppointment(first.pk);
    assert.equal(called.status, "Called");
    assert.ok(called.calledAt);

    // Re-initialize service to simulate server/browser reload from disk JSON.
    const reloaded = createAppointmentService({ dataPath: dataDir, schemaPath: SCHEMA_DIR });
    const snap = reloaded.getSnapshot();
    assert.equal(snap.currentCalled?.appointmentNumber, "APT-001");
    assert.equal(snap.nextWaiting?.appointmentNumber, "APT-002");

    const completed = reloaded.updateStatus(first.pk, "Completed");
    assert.equal(completed.status, "Completed");
    assert.equal(reloaded.getSnapshot().currentCalled, null);
    assert.equal(reloaded.getSnapshot().latestAppointment?.status, "Completed");

    reloaded.deleteAppointment(second.pk);
    assert.equal(reloaded.listAppointments().length, 1);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test("HTTP API and WebSocket hub broadcast registration, call, status update, and delete events", async () => {
  const dataDir = createTempDataDir();
  const { server, wsHub } = createAppServer({ dataPath: dataDir, schemaPath: SCHEMA_DIR });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  let ws;

  try {
    ws = await openTestWebSocket(port);
    const initialSync = await ws.nextMessage((m) => m.type === "snapshot" && m.event === "sync");
    assert.equal(initialSync.counts.total, 0);

    const regRes = await fetch(`${baseUrl}/api/appointments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ patientName: "Meera Nair", mobileNumber: "9988776655" })
    });
    assert.equal(regRes.status, 201);
    const regBody = await regRes.json();
    assert.equal(regBody.appointment.appointmentNumber, "APT-001");

    const wsReg = await ws.nextMessage((m) => m.type === "snapshot" && m.event === "registered");
    assert.equal(wsReg.counts.waiting, 1);

    const callRes = await fetch(`${baseUrl}/api/appointments/${regBody.appointment.pk}/call`, {
      method: "POST"
    });
    assert.equal(callRes.status, 200);

    const wsCall = await ws.nextMessage((m) => m.type === "snapshot" && m.event === "called");
    assert.equal(wsCall.currentCalled.patientName, "Meera Nair");
    assert.equal(wsCall.currentCalled.status, "Called");

    const patchRes = await fetch(`${baseUrl}/api/appointments/${regBody.appointment.pk}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "Completed" })
    });
    assert.equal(patchRes.status, 200);

    const wsCompleted = await ws.nextMessage((m) => m.type === "snapshot" && m.event === "status_updated");
    assert.equal(wsCompleted.latestAppointment.status, "Completed");

    const delRes = await fetch(`${baseUrl}/api/appointments/${regBody.appointment.pk}`, {
      method: "DELETE"
    });
    assert.equal(delRes.status, 200);

    const wsDeleted = await ws.nextMessage((m) => m.type === "snapshot" && m.event === "deleted");
    assert.equal(wsDeleted.counts.total, 0);
  } finally {
    ws?.socket?.destroy();
    wsHub.closeAll();
    const closed = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections?.();
    await closed;
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
