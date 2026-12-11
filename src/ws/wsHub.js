import crypto from "node:crypto";

const WS_MAGIC_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const OPCODE_TEXT = 0x1;
const OPCODE_CLOSE = 0x8;
const OPCODE_PING = 0x9;
const OPCODE_PONG = 0xA;

/**
 * Encodes an RFC 6455 WebSocket frame from the server (unmasked).
 */
function encodeFrame(opcode, payloadBuffer = Buffer.alloc(0)) {
  const length = payloadBuffer.length;
  let header;

  if (length < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = length;
  } else if (length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(length), 2);
  }

  return Buffer.concat([header, payloadBuffer]);
}

/**
 * Parses as many complete WebSocket frames as available in `buffer`.
 * Returns `{ frames, remaining }`.
 */
function decodeFrames(buffer) {
  const frames = [];
  let offset = 0;

  while (offset + 2 <= buffer.length) {
    const firstByte = buffer[offset];
    const secondByte = buffer[offset + 1];
    const opcode = firstByte & 0x0F;
    const isMasked = (secondByte & 0x80) !== 0;
    let payloadLength = secondByte & 0x7F;
    let cursor = offset + 2;

    if (payloadLength === 126) {
      if (cursor + 2 > buffer.length) break;
      payloadLength = buffer.readUInt16BE(cursor);
      cursor += 2;
    } else if (payloadLength === 127) {
      if (cursor + 8 > buffer.length) break;
      const bigLen = buffer.readBigUInt64BE(cursor);
      if (bigLen > BigInt(1024 * 1024)) {
        throw new Error("WebSocket frame exceeds 1MB safety limit.");
      }
      payloadLength = Number(bigLen);
      cursor += 8;
    }

    const maskLength = isMasked ? 4 : 0;
    if (cursor + maskLength + payloadLength > buffer.length) break;

    let payload = buffer.subarray(cursor + maskLength, cursor + maskLength + payloadLength);
    if (isMasked) {
      const mask = buffer.subarray(cursor, cursor + 4);
      const unmasked = Buffer.alloc(payloadLength);
      for (let i = 0; i < payloadLength; i++) {
        unmasked[i] = payload[i] ^ mask[i % 4];
      }
      payload = unmasked;
    }

    frames.push({ opcode, payload });
    offset = cursor + maskLength + payloadLength;
  }

  return {
    frames,
    remaining: buffer.subarray(offset)
  };
}

/**
 * Lightweight RFC 6455 WebSocket hub built on standard Node.js primitives.
 */
export function createWsHub({ onClientMessage, onClientConnected } = {}) {
  const clients = new Set();

  const heartbeat = setInterval(() => {
    const pingFrame = encodeFrame(OPCODE_PING);
    for (const client of clients) {
      if (!client.socket.destroyed) {
        client.socket.write(pingFrame);
      } else {
        clients.delete(client);
      }
    }
  }, 25000);
  heartbeat.unref?.();

  function sendToClient(client, data) {
    if (client.socket.destroyed) return;
    const payload = Buffer.from(JSON.stringify(data), "utf-8");
    client.socket.write(encodeFrame(OPCODE_TEXT, payload));
  }

  function broadcast(data) {
    const payload = Buffer.from(JSON.stringify(data), "utf-8");
    const frame = encodeFrame(OPCODE_TEXT, payload);

    for (const client of clients) {
      if (client.socket.destroyed) {
        clients.delete(client);
        continue;
      }
      client.socket.write(frame);
    }
  }

  function getClientStats() {
    const screens = [];
    let doctorCount = 0;
    let displayCount = 0;

    for (const client of clients) {
      if (client.role === "display") {
        displayCount += 1;
        screens.push(client.screen || `Display-${displayCount}`);
      } else {
        doctorCount += 1;
      }
    }

    return {
      totalClients: clients.size,
      doctorCount,
      displayCount,
      screens
    };
  }

  function handleUpgrade(req, socket) {
    const key = req.headers["sec-websocket-key"];
    if (!key) {
      socket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
      socket.destroy();
      return;
    }

    const url = new URL(req.url || "/ws", "http://localhost");
    const role = url.searchParams.get("role") || "display";
    const screen = url.searchParams.get("screen") || "Main Lobby";

    const acceptKey = crypto
      .createHash("sha1")
      .update(`${key}${WS_MAGIC_GUID}`)
      .digest("base64");

    socket.write(
      [
        "HTTP/1.1 101 Switching Protocols",
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Accept: ${acceptKey}`,
        "",
        ""
      ].join("\r\n")
    );

    const client = {
      id: crypto.randomUUID(),
      role,
      screen,
      socket,
      buffer: Buffer.alloc(0)
    };
    clients.add(client);

    socket.setNoDelay(true);

    if (onClientConnected) {
      onClientConnected(client, (payload) => sendToClient(client, payload));
    }

    socket.on("data", (chunk) => {
      client.buffer = Buffer.concat([client.buffer, chunk]);
      try {
        const { frames, remaining } = decodeFrames(client.buffer);
        client.buffer = remaining;

        for (const frame of frames) {
          if (frame.opcode === OPCODE_CLOSE) {
            socket.end(encodeFrame(OPCODE_CLOSE));
            clients.delete(client);
            return;
          }
          if (frame.opcode === OPCODE_PING) {
            socket.write(encodeFrame(OPCODE_PONG, frame.payload));
            continue;
          }
          if (frame.opcode === OPCODE_TEXT && onClientMessage) {
            try {
              const parsed = JSON.parse(frame.payload.toString("utf-8"));
              onClientMessage(parsed, client, (payload) => sendToClient(client, payload));
            } catch {
              // Ignore malformed JSON frames from clients.
            }
          }
        }
      } catch {
        socket.destroy();
        clients.delete(client);
      }
    });

    const cleanup = () => {
      clients.delete(client);
    };

    socket.on("close", cleanup);
    socket.on("error", cleanup);
  }

  function closeAll() {
    clearInterval(heartbeat);
    for (const client of clients) {
      try {
        client.socket.end(encodeFrame(OPCODE_CLOSE));
      } catch {
        client.socket.destroy();
      }
    }
    clients.clear();
  }

  return {
    handleUpgrade,
    broadcast,
    getClientStats,
    closeAll
  };
}
