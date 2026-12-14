// What the page needs to show a loaded schema: its services and methods, each with a starting request message and the assumed class.
const { templateFor } = require('./template');
const { defaultCallClass } = require('./status');

const MAX_METHODS = 500;

function describe(schema) {
  let count = 0;
  const services = Object.values(schema.services).filter((s) => !/\.ServerReflection$/.test(s.name)).map((service) => ({
    name: service.name,
    methods: service.methods.slice(0, Math.max(0, MAX_METHODS - count)).map((m) => {
      count += 1;
      const kind = m.clientStreaming && m.serverStreaming ? 'bidirectional' : m.clientStreaming ? 'client-stream' : m.serverStreaming ? 'server-stream' : 'unary';
      return { name: m.name, input: m.input, output: m.output, clientStreaming: !!m.clientStreaming, serverStreaming: !!m.serverStreaming, kind, callClass: defaultCallClass(m.name), template: templateFor(schema, m.input) };
    }),
  }));
  return { services, problems: schema.problems || [] };
}

module.exports = { describe, MAX_METHODS };
