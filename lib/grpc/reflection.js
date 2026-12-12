// gRPC server reflection: asks a server what services it has and how their messages look, so no .proto file is needed.
// The call goes through openGrpc, so it passes the same destination, DNS, proxy and size checks as every other call.
const { buildSchema } = require('./proto');
const { decodeFileDescriptor, schemaFromDescriptors } = require('./descriptors');
const { openGrpc } = require('../streams/grpc');

const proto = (pkg) => `syntax = "proto3"; package ${pkg};
service ServerReflection { rpc ServerReflectionInfo (stream ServerReflectionRequest) returns (stream ServerReflectionResponse); }
message ServerReflectionRequest { string host = 1; oneof message_request { string file_by_filename = 3; string file_containing_symbol = 4; string list_services = 7; } }
message ServerReflectionResponse { string valid_host = 1; oneof message_response { FileDescriptorResponse file_descriptor_response = 4; ListServiceResponse list_services_response = 6; ErrorResponse error_response = 7; } }
message FileDescriptorResponse { repeated bytes file_descriptor_proto = 1; }
message ListServiceResponse { repeated ServiceResponse service = 1; }
message ServiceResponse { string name = 1; }
message ErrorResponse { int32 error_code = 1; string error_message = 2; }`;

const VERSIONS = ['grpc.reflection.v1', 'grpc.reflection.v1alpha'];
const LIMITS = { maxMessageBytes: 8 * 1024 * 1024, previewBytes: 1024 * 1024, maxDurationMs: 60000 };
const MAX_FILES = 200;

async function discoverWith(version, { url, policy, signal, metadata, deadlineMs }) {
  const schema = buildSchema({ 'reflection.proto': proto(version) });
  const rpc = { service: `${version}.ServerReflection`, name: 'ServerReflectionInfo', input: `${version}.ServerReflectionRequest`, output: `${version}.ServerReflectionResponse`, clientStreaming: true, serverStreaming: true };
  const call = await openGrpc({ url, rpc, schema, metadata, deadlineMs: deadlineMs || 15000, messages: [], policy, signal, limits: LIMITS });
  const iterator = call.events[Symbol.asyncIterator]();
  // One question at a time: send it, then read until its answer (or the end of the call) arrives.
  const ask = async (request) => {
    await call.send(request);
    for (;;) {
      const next = await iterator.next();
      if (next.done) throw new Error('The server ended the call without answering.');
      const event = next.value;
      if (event.type === 'message') {
        if (event.truncated) throw new Error('A reflection answer is too large to read.');
        return JSON.parse(event.data);
      }
      if (event.type === 'close') throw Object.assign(new Error(event.reason || 'The server ended the call.'), { grpcCode: event.code, status: event.status });
      if (event.type === 'error') throw event.error || new Error(event.message);
    }
  };
  try {
    const listed = await ask({ listServices: '*' });
    if (listed.errorResponse) throw new Error(listed.errorResponse.errorMessage || 'The server refused to list its services.');
    const services = ((listed.listServicesResponse && listed.listServicesResponse.service) || []).map((s) => s.name).filter((n) => !/\.ServerReflection$/.test(n));
    const files = new Map();
    const take = (response) => {
      if (response.errorResponse) throw new Error(response.errorResponse.errorMessage || 'The server could not describe that.');
      for (const b64 of (response.fileDescriptorResponse && response.fileDescriptorResponse.fileDescriptorProto) || []) {
        const file = decodeFileDescriptor(Buffer.from(b64, 'base64'));
        if (file.name && !files.has(file.name)) files.set(file.name, file);
      }
    };
    for (const name of services) take(await ask({ fileContainingSymbol: name }));
    // A file may import others the server has not sent yet; ask for each by name until nothing is missing.
    for (let round = 0; round < MAX_FILES; round += 1) {
      const missing = [...files.values()].flatMap((f) => f.dependency || []).find((d) => !files.has(d));
      if (!missing) break;
      try { take(await ask({ fileByFilename: missing })); } catch { files.set(missing, { name: missing, package: '', message_type: [] }); }
    }
    const schemaOut = schemaFromDescriptors([...files.values()]);
    return { schema: schemaOut, services, files: [...files.keys()], version };
  } finally {
    call.stop();
  }
}

/** Tries reflection v1, then v1alpha when the server does not know v1. */
async function discover(options) {
  let last;
  for (const version of VERSIONS) {
    try { return await discoverWith(version, options); } catch (error) {
      last = error;
      if (error && error.grpcCode !== 12) break;   // only "unimplemented" means "try the older name"
    }
  }
  if (last && last.grpcCode === 12) throw new Error('The server does not offer gRPC reflection. Load the .proto files instead.');
  throw last;
}

module.exports = { discover, proto, VERSIONS };
