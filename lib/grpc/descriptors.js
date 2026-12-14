// protobuf descriptors (FileDescriptorProto), the form a server's reflection service describes itself in. Reading them gives the same schema
// proto.js builds from text; writing them lets a fixture server answer reflection from a .proto file, which also checks the reading.
const { buildSchema } = require('./proto');
const { encodeMessage, decodeMessage } = require('./codec');

const DESCRIPTOR_PROTO = `syntax = "proto2"; package google.protobuf;
message FileDescriptorSet { repeated FileDescriptorProto file = 1; }
message FileDescriptorProto { optional string name = 1; optional string package = 2; repeated string dependency = 3; repeated DescriptorProto message_type = 4;
  repeated EnumDescriptorProto enum_type = 5; repeated ServiceDescriptorProto service = 6; optional string syntax = 12; }
message DescriptorProto { optional string name = 1; repeated FieldDescriptorProto field = 2; repeated DescriptorProto nested_type = 3; repeated EnumDescriptorProto enum_type = 4;
  repeated OneofDescriptorProto oneof_decl = 8; optional MessageOptions options = 7; }
message FieldDescriptorProto { optional string name = 1; optional int32 number = 3; optional int32 label = 4; optional int32 type = 5; optional string type_name = 6;
  optional int32 oneof_index = 9; optional FieldOptions options = 8; optional bool proto3_optional = 17; }
message OneofDescriptorProto { optional string name = 1; }
message EnumDescriptorProto { optional string name = 1; repeated EnumValueDescriptorProto value = 2; }
message EnumValueDescriptorProto { optional string name = 1; optional int32 number = 2; }
message ServiceDescriptorProto { optional string name = 1; repeated MethodDescriptorProto method = 2; }
message MethodDescriptorProto { optional string name = 1; optional string input_type = 2; optional string output_type = 3; optional bool client_streaming = 5; optional bool server_streaming = 6; }
message MessageOptions { optional bool map_entry = 7; }
message FieldOptions { optional bool packed = 2; }`;

const TYPE_NAMES = { 1: 'double', 2: 'float', 3: 'int64', 4: 'uint64', 5: 'int32', 6: 'fixed64', 7: 'fixed32', 8: 'bool', 9: 'string', 12: 'bytes', 13: 'uint32', 15: 'sfixed32', 16: 'sfixed64', 17: 'sint32', 18: 'sint64' };
const TYPE_NUMBERS = Object.fromEntries(Object.entries(TYPE_NAMES).map(([n, name]) => [name, Number(n)]));
const LABELS = { 1: 'optional', 2: 'required', 3: 'repeated' };

let descriptorSchema = null;
const dschema = () => { descriptorSchema = descriptorSchema || buildSchema({ 'descriptor.proto': DESCRIPTOR_PROTO }); return descriptorSchema; };
const FILE = 'google.protobuf.FileDescriptorProto';

const decodeFileDescriptor = (buffer) => decodeMessage(dschema(), FILE, buffer);
const strip = (name) => String(name || '').replace(/^\./, '');

/**
 * Builds a schema from decoded file descriptors (as decodeFileDescriptor returns them).
 * A type that names a message or an enum is told apart by looking every full name up in what the files declare.
 */
function schemaFromDescriptors(files) {
  const schema = { messages: {}, enums: {}, services: {}, problems: [], files: files.map((f) => f.name) };
  const entries = [];   // map entry messages, removed from the result
  const walk = (file, scope, msgs = [], enums = []) => {
    for (const e of enums) {
      const full = `${scope}${e.name}`;
      const values = Object.fromEntries((e.value || []).map((v) => [v.name, v.number || 0]));
      schema.enums[full] = { name: full, file: file.name, package: file.package || '', values, byNumber: Object.fromEntries(Object.entries(values).map(([k, v]) => [v, k])) };
    }
    for (const m of msgs) {
      const full = `${scope}${m.name}`;
      const oneofs = (m.oneofDecl || []).map((o) => o.name);
      const isEntry = !!(m.options && m.options.mapEntry);
      const fields = (m.field || []).map((f) => ({
        name: f.name, number: f.number, type: f.typeName ? strip(f.typeName) : TYPE_NAMES[f.type] || `type${f.type}`, label: LABELS[f.label] === 'repeated' ? 'repeated' : f.proto3Optional ? 'optional' : '',
        repeated: LABELS[f.label] === 'repeated', map: null, oneof: f.oneofIndex !== undefined && !f.proto3Optional ? oneofs[f.oneofIndex] || '' : '', packed: f.options && f.options.packed,
        _typeNumber: f.type,
      }));
      if (isEntry) entries.push(full);
      schema.messages[full] = { name: full, syntax: file.syntax || 'proto2', fields, file: file.name, package: file.package || '' };
      walk(file, `${full}.`, m.nestedType, m.enumType);
    }
  };
  for (const file of files) walk(file, file.package ? `${file.package}.` : '', file.messageType, file.enumType);
  for (const message of Object.values(schema.messages)) {
    for (const field of message.fields) {
      const entry = field.repeated && schema.messages[field.type] && entries.includes(field.type) ? schema.messages[field.type] : null;
      if (entry) {
        const key = entry.fields.find((f) => f.number === 1); const value = entry.fields.find((f) => f.number === 2);
        field.map = { key: key.type, value: value.type }; field.type = 'map'; field.kind = 'map'; field.label = '';
      } else {
        field.kind = TYPE_NUMBERS[field.type] !== undefined ? 'scalar' : schema.enums[field.type] ? 'enum' : schema.messages[field.type] ? 'message' : 'message';
        if (field.kind === 'message' && !schema.messages[field.type] && TYPE_NAMES[field._typeNumber] === undefined) schema.problems.push(`${message.name}.${field.name}: the type ${field.type} is not described by the server.`);
      }
      delete field._typeNumber;
    }
  }
  for (const m of entries) delete schema.messages[m];
  for (const file of files) {
    for (const s of file.service || []) {
      const full = `${file.package ? `${file.package}.` : ''}${s.name}`;
      schema.services[full] = { name: full, file: file.name, package: file.package || '', methods: (s.method || []).map((m) => ({ name: m.name, input: strip(m.inputType), output: strip(m.outputType), clientStreaming: !!m.clientStreaming, serverStreaming: !!m.serverStreaming })) };
    }
  }
  return schema;
}

/** The descriptor of one source file of a schema made by proto.js, as bytes. */
function encodeFileDescriptor(schema, fileName) {
  const entries = {};
  const inFile = (x) => x.file === fileName;
  const pkg = (Object.values(schema.messages).find(inFile) || Object.values(schema.enums).find(inFile) || Object.values(schema.services).find(inFile) || {}).package || '';
  const prefix = pkg ? `${pkg}.` : '';
  const syntax = (Object.values(schema.messages).find(inFile) || {}).syntax || 'proto3';
  const fieldOf = (message, f) => {
    const out = { name: f.name, number: f.number, label: f.repeated ? 3 : 1, ...(f.label === 'optional' && message.syntax === 'proto3' ? { proto3Optional: true } : {}) };
    if (f.kind === 'map') {
      const entryName = `${f.name.replace(/(^|_)([a-z])/g, (_m, _u, c) => c.toUpperCase())}Entry`;
      const full = `${message.name}.${entryName}`;
      entries[message.name] = entries[message.name] || [];
      const typeOf = (t) => (TYPE_NUMBERS[t] ? { type: TYPE_NUMBERS[t] } : { type: schema.enums[t] ? 14 : 11, typeName: `.${t}` });
      entries[message.name].push({ name: entryName, field: [{ name: 'key', number: 1, label: 1, ...typeOf(f.map.key) }, { name: 'value', number: 2, label: 1, ...typeOf(f.map.value) }], options: { mapEntry: true } });
      return { ...out, label: 3, type: 11, typeName: `.${full}` };
    }
    if (f.kind === 'scalar') return { ...out, type: TYPE_NUMBERS[f.type] };
    return { ...out, type: f.kind === 'enum' ? 14 : 11, typeName: `.${f.type}` };
  };
  const build = (name) => {
    const message = schema.messages[name];
    const oneofs = [...new Set(message.fields.filter((f) => f.oneof).map((f) => f.oneof))];
    const fields = message.fields.map((f) => ({ ...fieldOf(message, f), ...(f.oneof ? { oneofIndex: oneofs.indexOf(f.oneof) } : {}) }));
    const nested = Object.keys(schema.messages).filter((n) => n.startsWith(`${name}.`) && !n.slice(name.length + 1).includes('.') && inFile(schema.messages[n])).map(build);
    const nestedEnums = Object.keys(schema.enums).filter((n) => n.startsWith(`${name}.`) && !n.slice(name.length + 1).includes('.') && inFile(schema.enums[n])).map(buildEnum);
    return { name: name.slice(name.lastIndexOf('.') + 1), field: fields, nestedType: [...nested, ...(entries[name] || [])], enumType: nestedEnums, oneofDecl: oneofs.map((o) => ({ name: o })) };
  };
  const buildEnum = (name) => ({ name: name.slice(name.lastIndexOf('.') + 1), value: Object.entries(schema.enums[name].values).map(([k, v]) => ({ name: k, number: v })) });
  const top = (map) => Object.keys(map).filter((n) => inFile(map[n]) && n.startsWith(prefix) && !n.slice(prefix.length).includes('.'));
  const file = {
    name: fileName, package: pkg, syntax,
    dependency: [], messageType: top(schema.messages).map(build), enumType: top(schema.enums).map(buildEnum),
    service: Object.values(schema.services).filter(inFile).map((s) => ({ name: s.name.slice(prefix.length), method: s.methods.map((m) => ({ name: m.name, inputType: `.${m.input}`, outputType: `.${m.output}`, clientStreaming: m.clientStreaming, serverStreaming: m.serverStreaming })) })),
  };
  return encodeMessage(dschema(), FILE, file);
}

module.exports = { DESCRIPTOR_PROTO, decodeFileDescriptor, schemaFromDescriptors, encodeFileDescriptor };
