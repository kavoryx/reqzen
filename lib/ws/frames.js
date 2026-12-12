// WebSocket framing (RFC 6455), shared by the client and the fixture server. Pure: bytes in, frames out. No sockets here.
const crypto = require('crypto');

const OPCODES = { continuation: 0x0, text: 0x1, binary: 0x2, close: 0x8, ping: 0x9, pong: 0xa };
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

const acceptKey = (key) => crypto.createHash('sha1').update(`${key}${GUID}`).digest('base64');
const newKey = () => crypto.randomBytes(16).toString('base64');

/** One frame as bytes. Client frames must be masked (`mask: true`); server frames are not. */
function encodeFrame({ opcode, payload = Buffer.alloc(0), mask = false, fin = true }) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  const length = body.length;
  const head = [];
  head.push((fin ? 0x80 : 0) | opcode);
  const maskBit = mask ? 0x80 : 0;
  if (length < 126) head.push(maskBit | length);
  else if (length < 65536) head.push(maskBit | 126, (length >> 8) & 0xff, length & 0xff);
  else { head.push(maskBit | 127); const big = Buffer.alloc(8); big.writeBigUInt64BE(BigInt(length)); head.push(...big); }
  let out = Buffer.from(head);
  if (mask) {
    const key = crypto.randomBytes(4);
    const masked = Buffer.alloc(length);
    for (let i = 0; i < length; i += 1) masked[i] = body[i] ^ key[i % 4];
    out = Buffer.concat([out, key, masked]);
  } else {
    out = Buffer.concat([out, body]);
  }
  return out;
}

/** A close frame payload: 2-byte code and a short reason. */
const closePayload = (code, reason = '') => Buffer.concat([Buffer.from([(code >> 8) & 0xff, code & 0xff]), Buffer.from(String(reason).slice(0, 120))]);

/**
 * Turns a byte stream into frames. `maxFrameBytes` stops an oversized frame as soon as its header is read, before any of it is buffered.
 * push() returns the complete frames so far; it throws a ProtocolError for anything that breaks the rules.
 */
class FrameParser {
  constructor({ maxFrameBytes = 1024 * 1024 } = {}) { this.buffer = Buffer.alloc(0); this.maxFrameBytes = maxFrameBytes; }

  push(chunk) {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    const frames = [];
    for (;;) {
      const frame = this.next();
      if (!frame) break;
      frames.push(frame);
    }
    return frames;
  }

  next() {
    const b = this.buffer;
    if (b.length < 2) return null;
    const fin = (b[0] & 0x80) !== 0;
    if ((b[0] & 0x70) !== 0) throw protocolError(1002, 'Reserved bits are set.');
    const opcode = b[0] & 0x0f;
    const masked = (b[1] & 0x80) !== 0;
    let length = b[1] & 0x7f;
    let offset = 2;
    if (length === 126) { if (b.length < 4) return null; length = b.readUInt16BE(2); offset = 4; }
    else if (length === 127) {
      if (b.length < 10) return null;
      const big = b.readBigUInt64BE(2);
      if (big > BigInt(Number.MAX_SAFE_INTEGER)) throw protocolError(1009, 'A frame is far too large.');
      length = Number(big); offset = 10;
    }
    if (opcode >= 0x8 && (!fin || length > 125)) throw protocolError(1002, 'A control frame is malformed.');
    if (length > this.maxFrameBytes) throw protocolError(1009, 'A message is larger than the limit.');
    const total = offset + (masked ? 4 : 0) + length;
    if (b.length < total) return null;
    let payload = b.subarray(offset + (masked ? 4 : 0), total);
    if (masked) {
      const key = b.subarray(offset, offset + 4);
      const unmasked = Buffer.alloc(length);
      for (let i = 0; i < length; i += 1) unmasked[i] = payload[i] ^ key[i % 4];
      payload = unmasked;
    } else {
      payload = Buffer.from(payload);
    }
    this.buffer = b.subarray(total);
    return { fin, opcode, masked, payload };
  }
}

function protocolError(code, message) { return Object.assign(new Error(message), { wsCode: code, protocol: true }); }

module.exports = { OPCODES, GUID, acceptKey, newKey, encodeFrame, closePayload, FrameParser, protocolError };
