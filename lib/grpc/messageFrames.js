// gRPC message framing: one flag byte (0 = not compressed) and a 4-byte big-endian length before every message. Shared with the fixture server.
const HEADER = 5;

const frameMessage = (payload) => { const head = Buffer.alloc(HEADER); head.writeUInt32BE(payload.length, 1); return Buffer.concat([head, payload]); };

class MessageParser {
  constructor({ maxMessageBytes = 4 * 1024 * 1024 } = {}) { this.buffer = Buffer.alloc(0); this.max = maxMessageBytes; }

  /** Complete messages so far. Throws for a compressed message, or one larger than the limit (checked from the header, before it is buffered). */
  push(chunk) {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    const out = [];
    for (;;) {
      if (this.buffer.length < HEADER) break;
      const flag = this.buffer[0];
      const length = this.buffer.readUInt32BE(1);
      if (flag !== 0) throw Object.assign(new Error('The server sent a compressed message, which is not supported. Reqzen asks for uncompressed messages.'), { grpcStatus: 12 });
      if (length > this.max) throw Object.assign(new Error('A message is larger than the limit.'), { tooLarge: true, size: length });
      if (this.buffer.length < HEADER + length) break;
      out.push(this.buffer.subarray(HEADER, HEADER + length));
      this.buffer = this.buffer.subarray(HEADER + length);
    }
    return out;
  }

  get pending() { return this.buffer.length; }
}

module.exports = { frameMessage, MessageParser, HEADER };
