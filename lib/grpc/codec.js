// Protobuf wire format <-> JSON, using a schema from proto.js. Follows the protobuf JSON mapping: 64-bit integers are strings, bytes are base64,
// enums are names, field names are lowerCamelCase (the original name is accepted too). Pure functions; every failure names the path to the value.
const MAX_DEPTH = 64;
const WIRE = { varint: 0, fixed64: 1, bytes: 2, fixed32: 5 };
const INT_TYPES = {
  int32: { bits: 32, signed: true }, sint32: { bits: 32, signed: true, zigzag: true }, sfixed32: { bits: 32, signed: true, fixed: true },
  uint32: { bits: 32, signed: false }, fixed32: { bits: 32, signed: false, fixed: true },
  int64: { bits: 64, signed: true }, sint64: { bits: 64, signed: true, zigzag: true }, sfixed64: { bits: 64, signed: true, fixed: true },
  uint64: { bits: 64, signed: false }, fixed64: { bits: 64, signed: false, fixed: true },
};

class CodecError extends Error { constructor(message, path = '') { super(path ? `${path}: ${message}` : message); this.name = 'CodecError'; this.path = path; } }

const camel = (name) => name.replace(/_([a-z0-9])/g, (_m, c) => c.toUpperCase());

function varintBytes(value) {
  let v = BigInt.asUintN(64, value);
  const out = [];
  while (v >= 0x80n) { out.push(Number(v & 0x7fn) | 0x80); v >>= 7n; }
  out.push(Number(v));
  return Buffer.from(out);
}

class Reader {
  constructor(buffer) { this.b = buffer; this.i = 0; }
  get done() { return this.i >= this.b.length; }
  varint() {
    let result = 0n; let shift = 0n;
    for (let n = 0; n < 10; n += 1) {
      if (this.i >= this.b.length) throw new CodecError('The message is cut short.');
      const byte = this.b[this.i]; this.i += 1;
      result |= BigInt(byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) return result;
      shift += 7n;
    }
    throw new CodecError('A number is too long.');
  }
  take(n) { if (n < 0 || this.i + n > this.b.length) throw new CodecError('The message is cut short.'); const out = this.b.subarray(this.i, this.i + n); this.i += n; return out; }
}

const fromWire = (type, raw) => {
  const spec = INT_TYPES[type];
  let v = BigInt.asUintN(spec.bits, raw);
  if (spec.zigzag) v = BigInt.asUintN(spec.bits, (v >> 1n) ^ -(v & 1n));
  if (spec.signed) v = BigInt.asIntN(spec.bits, v);
  return spec.bits === 64 ? v.toString() : Number(v);
};

function toBigInt(type, value, path) {
  const spec = INT_TYPES[type];
  let v;
  if (typeof value === 'number') { if (!Number.isInteger(value)) throw new CodecError('Expected a whole number.', path); v = BigInt(value); }
  else if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) v = BigInt(value.trim());
  else if (typeof value === 'bigint') v = value;
  else throw new CodecError('Expected a whole number.', path);
  const min = spec.signed ? -(1n << BigInt(spec.bits - 1)) : 0n;
  const max = spec.signed ? (1n << BigInt(spec.bits - 1)) - 1n : (1n << BigInt(spec.bits)) - 1n;
  if (v < min || v > max) throw new CodecError(`${value} does not fit in ${type}.`, path);
  return v;
}

const unpackedByDefault = (message, field) => field.packed === false || (message.syntax === 'proto2' && field.packed !== true);

// ---------- encode ----------

function encodeScalar(type, value, path) {
  if (INT_TYPES[type]) {
    const spec = INT_TYPES[type];
    const v = toBigInt(type, value, path);
    if (spec.fixed) { const out = Buffer.alloc(spec.bits / 8); if (spec.bits === 64) out.writeBigUInt64LE(BigInt.asUintN(64, v)); else out.writeUInt32LE(Number(BigInt.asUintN(32, v))); return { wire: spec.bits === 64 ? WIRE.fixed64 : WIRE.fixed32, bytes: out }; }
    let u = v;
    if (spec.zigzag) u = BigInt.asUintN(spec.bits, (v << 1n) ^ (v >> BigInt(spec.bits - 1)));
    return { wire: WIRE.varint, bytes: varintBytes(spec.signed && !spec.zigzag ? BigInt.asUintN(64, v) : u) };
  }
  if (type === 'bool') { if (typeof value !== 'boolean') throw new CodecError('Expected true or false.', path); return { wire: WIRE.varint, bytes: Buffer.from([value ? 1 : 0]) }; }
  if (type === 'string') { if (typeof value !== 'string') throw new CodecError('Expected text.', path); return { wire: WIRE.bytes, bytes: Buffer.from(value, 'utf8') }; }
  if (type === 'bytes') {
    if (typeof value !== 'string' || !/^[A-Za-z0-9+/_-]*={0,2}$/.test(value)) throw new CodecError('Expected base64 text.', path);
    return { wire: WIRE.bytes, bytes: Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/'), 'base64') };
  }
  if (type === 'double' || type === 'float') {
    let n = value;
    if (typeof n === 'string') n = n === 'NaN' ? NaN : n === 'Infinity' ? Infinity : n === '-Infinity' ? -Infinity : Number(n);
    if (typeof n !== 'number' || (Number.isNaN(n) && value !== 'NaN' && !Number.isNaN(value))) throw new CodecError('Expected a number.', path);
    const out = Buffer.alloc(type === 'double' ? 8 : 4);
    if (type === 'double') out.writeDoubleLE(n); else out.writeFloatLE(n);
    return { wire: type === 'double' ? WIRE.fixed64 : WIRE.fixed32, bytes: out };
  }
  throw new CodecError(`Unknown type ${type}.`, path);
}

function encodeEnum(schema, typeName, value, path) {
  const e = schema.enums[typeName];
  let n;
  if (typeof value === 'string' && value in e.values) n = e.values[value];
  else if (typeof value === 'number' && Number.isInteger(value)) n = value;
  else throw new CodecError(`Expected one of ${Object.keys(e.values).join(', ')}.`, path);
  return { wire: WIRE.varint, bytes: varintBytes(BigInt(n)) };
}

const tag = (number, wire) => varintBytes(BigInt(number) * 8n + BigInt(wire));
const lengthDelimited = (number, body) => Buffer.concat([tag(number, WIRE.bytes), varintBytes(BigInt(body.length)), body]);

function findField(message, key) {
  return message.fields.find((f) => f.name === key) || message.fields.find((f) => camel(f.name) === key);
}

function encodeMessage(schema, typeName, json, path = '', depth = 0) {
  const message = schema.messages[typeName];
  if (!message) throw new CodecError(`The message type ${typeName} is not in the schema.`, path);
  if (depth > MAX_DEPTH) throw new CodecError('The message is nested too deeply.', path);
  if (json === null || typeof json !== 'object' || Array.isArray(json)) throw new CodecError('Expected an object.', path);
  const parts = [];
  for (const key of Object.keys(json)) {
    const field = findField(message, key);
    const where = path ? `${path}.${key}` : key;
    if (!field) throw new CodecError(`${typeName} has no field called ${key}.`, where);
    const value = json[key];
    if (value === null) continue;
    const one = (v, p) => {
      if (field.kind === 'message') return { wire: WIRE.bytes, bytes: encodeMessage(schema, field.type, v, p, depth + 1) };
      if (field.kind === 'enum') return encodeEnum(schema, field.type, v, p);
      return encodeScalar(field.type, v, p);
    };
    if (field.kind === 'map') {
      if (typeof value !== 'object' || Array.isArray(value)) throw new CodecError('Expected an object of keys and values.', where);
      for (const [k, v] of Object.entries(value)) {
        const keyValue = field.map.key === 'bool' ? (k === 'true' ? true : k === 'false' ? false : k) : k;
        const kEnc = encodeScalar(field.map.key, keyValue, `${where}.${k}`);
        const valueType = field.map.value;
        const vField = { kind: SCALAR_SET.has(valueType) ? 'scalar' : schema.enums[valueType] ? 'enum' : 'message', type: valueType };
        const vEnc = vField.kind === 'message' ? { wire: WIRE.bytes, bytes: encodeMessage(schema, valueType, v, `${where}.${k}`, depth + 1) } : vField.kind === 'enum' ? encodeEnum(schema, valueType, v, `${where}.${k}`) : encodeScalar(valueType, v, `${where}.${k}`);
        const entry = Buffer.concat([tag(1, kEnc.wire), kEnc.wire === WIRE.bytes ? varintBytes(BigInt(kEnc.bytes.length)) : Buffer.alloc(0), kEnc.bytes, tag(2, vEnc.wire), vEnc.wire === WIRE.bytes ? varintBytes(BigInt(vEnc.bytes.length)) : Buffer.alloc(0), vEnc.bytes]);
        parts.push(lengthDelimited(field.number, entry));
      }
    } else if (field.repeated) {
      if (!Array.isArray(value)) throw new CodecError('Expected a list.', where);
      const encoded = value.map((v, i) => one(v, `${where}[${i}]`));
      const packable = field.kind === 'enum' || (field.kind === 'scalar' && !['string', 'bytes'].includes(field.type));
      if (packable && !unpackedByDefault(message, field)) { if (encoded.length) parts.push(lengthDelimited(field.number, Buffer.concat(encoded.map((e) => e.bytes)))); }
      else for (const e of encoded) parts.push(e.wire === WIRE.bytes ? lengthDelimited(field.number, e.bytes) : Buffer.concat([tag(field.number, e.wire), e.bytes]));
    } else {
      const e = one(value, where);
      const implicit = message.syntax === 'proto3' && field.label !== 'optional' && !field.oneof && field.kind !== 'message';
      if (implicit && isZero(field, value, e)) continue;
      parts.push(e.wire === WIRE.bytes ? lengthDelimited(field.number, e.bytes) : Buffer.concat([tag(field.number, e.wire), e.bytes]));
    }
  }
  return Buffer.concat(parts);
}
const SCALAR_SET = new Set(['double', 'float', 'int32', 'int64', 'uint32', 'uint64', 'sint32', 'sint64', 'fixed32', 'fixed64', 'sfixed32', 'sfixed64', 'bool', 'string', 'bytes']);
function isZero(field, _value, encoded) {
  if (encoded.wire === WIRE.bytes) return encoded.bytes.length === 0;
  return encoded.bytes.every((b) => b === 0) || (encoded.wire === WIRE.varint && encoded.bytes.length === 1 && encoded.bytes[0] === 0);
}

// ---------- decode ----------

function decodeValue(schema, field, typeName, wire, reader, path, depth) {
  const kind = SCALAR_SET.has(typeName) ? 'scalar' : schema.enums[typeName] ? 'enum' : 'message';
  if (kind === 'message') {
    if (wire !== WIRE.bytes) throw new CodecError('A message must be length-delimited.', path);
    return decodeMessage(schema, typeName, reader.take(Number(reader.varint())), path, depth + 1);
  }
  if (kind === 'enum') {
    const raw = reader.varint();
    const n = Number(BigInt.asIntN(32, raw));
    return schema.enums[typeName].byNumber[n] || n;
  }
  const type = typeName;
  if (INT_TYPES[type]) {
    const spec = INT_TYPES[type];
    if (spec.fixed) {
      const bytes = reader.take(spec.bits / 8);
      const raw = spec.bits === 64 ? bytes.readBigUInt64LE() : BigInt(bytes.readUInt32LE());
      return fromWire(type, raw);
    }
    return fromWire(type, reader.varint());
  }
  if (type === 'bool') return reader.varint() !== 0n;
  if (type === 'string') return reader.take(Number(reader.varint())).toString('utf8');
  if (type === 'bytes') return reader.take(Number(reader.varint())).toString('base64');
  const bytes = reader.take(type === 'double' ? 8 : 4);
  const n = type === 'double' ? bytes.readDoubleLE() : bytes.readFloatLE();
  return Number.isFinite(n) ? n : Number.isNaN(n) ? 'NaN' : n > 0 ? 'Infinity' : '-Infinity';
}

function decodeMessage(schema, typeName, buffer, path = '', depth = 0) {
  const message = schema.messages[typeName];
  if (!message) throw new CodecError(`The message type ${typeName} is not in the schema.`, path);
  if (depth > MAX_DEPTH) throw new CodecError('The message is nested too deeply.', path);
  const reader = new Reader(buffer);
  const out = {};
  const unknown = [];
  while (!reader.done) {
    const header = reader.varint();
    const number = Number(header >> 3n); const wire = Number(header & 7n);
    const field = message.fields.find((f) => f.number === number);
    const where = field ? (path ? `${path}.${camel(field.name)}` : camel(field.name)) : path;
    if (!field) {
      if (wire === WIRE.varint) unknown.push({ number, wire: 'varint', value: reader.varint().toString() });
      else if (wire === WIRE.fixed64) unknown.push({ number, wire: 'fixed64', value: reader.take(8).toString('hex') });
      else if (wire === WIRE.fixed32) unknown.push({ number, wire: 'fixed32', value: reader.take(4).toString('hex') });
      else if (wire === WIRE.bytes) unknown.push({ number, wire: 'bytes', value: reader.take(Number(reader.varint())).toString('hex') });
      else throw new CodecError(`A field uses an unsupported wire type (${wire}).`, path);
      continue;
    }
    const key = camel(field.name);
    if (field.kind === 'map') {
      const entry = reader.take(Number(reader.varint()));
      const er = new Reader(entry); let k; let v;
      while (!er.done) {
        const h = er.varint(); const n = Number(h >> 3n); const w = Number(h & 7n);
        if (n === 1) k = decodeValue(schema, field, field.map.key, w, er, where, depth);
        else if (n === 2) v = decodeValue(schema, field, field.map.value, w, er, where, depth);
        else throw new CodecError('A map entry has an unexpected field.', where);
      }
      out[key] = out[key] || {};
      out[key][String(k)] = v;
    } else if (field.repeated) {
      out[key] = out[key] || [];
      const packable = field.kind === 'enum' || (field.kind === 'scalar' && !['string', 'bytes'].includes(field.type));
      if (wire === WIRE.bytes && packable) { const r = new Reader(reader.take(Number(reader.varint()))); while (!r.done) out[key].push(decodeValue(schema, field, field.type, wire === WIRE.bytes ? INT_TYPES[field.type] && INT_TYPES[field.type].fixed ? (INT_TYPES[field.type].bits === 64 ? WIRE.fixed64 : WIRE.fixed32) : WIRE.varint : wire, r, `${where}[${out[key].length}]`, depth)); }
      else out[key].push(decodeValue(schema, field, field.type, wire, reader, `${where}[${out[key].length}]`, depth));
    } else {
      out[key] = decodeValue(schema, field, field.type, wire, reader, where, depth);
    }
  }
  if (unknown.length) out._unknown = unknown;
  return out;
}

module.exports = { encodeMessage, decodeMessage, CodecError, camel, MAX_DEPTH };
