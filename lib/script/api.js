'use strict';

// The only things a script can see. This text runs INSIDE the sandbox context, so everything it builds belongs to that context.
// Nothing from outside the context is ever handed in: the input arrives as one JSON string and the answers to send() arrive as
// JSON strings. That is what stops a script climbing out through a shared object (this.constructor.constructor('return process')()).

/** The source of the in-context bootstrap. `inputJson` is the JSON text of the input; it is embedded as a string literal. */
function bootstrapSource(inputJson, limits) {
  return `
'use strict';
var __input = JSON.parse(${JSON.stringify(inputJson)});
var __maxLogs = ${Number(limits.maxLogLines) | 0};
var __maxAsserts = ${Number(limits.maxAssertions) | 0};
var __logs = [];
var __asserts = [];
var __skipped = false;
var __pending = [];
var __waiting = {};
var __nextId = 1;
var __done = false;
var __error = null;
var __vars = Object.assign({}, __input.variables || {});
var __request = __input.request || null;
var __response = __input.response || null;
var __cap = function (value) { var t = typeof value === 'string' ? value : JSON.stringify(value); return String(t === undefined ? 'undefined' : t).slice(0, 2000); };

var variables = Object.freeze({
  get: function (name) { return Object.prototype.hasOwnProperty.call(__vars, name) ? __vars[name] : undefined; },
  set: function (name, value) {
    if (typeof name !== 'string' || !/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(name)) throw new Error('A variable name must start with a letter and use only letters, digits and _.');
    __vars[name] = String(value).slice(0, 2000);
  },
  all: function () { return Object.assign({}, __vars); },
});
var console = Object.freeze({ log: function () { if (__logs.length < __maxLogs) __logs.push(Array.prototype.map.call(arguments, __cap).join(' ')); } });
var assert = function (condition, message) {
  if (__asserts.length < __maxAsserts) __asserts.push({ ok: !!condition, message: String(message === undefined ? 'assertion' : message).slice(0, 300) });
};
var skip = function () { __skipped = true; };
var request = __request;
var response = __response === null ? undefined : Object.freeze(__response);
var send = function (req) {
  return new Promise(function (resolve, reject) {
    var id = __nextId++;
    __waiting[id] = { resolve: resolve, reject: reject };
    __pending.push({ id: id, request: JSON.stringify(req === undefined ? null : req) });
  });
};

// Called from outside the context with plain strings only.
var __take = function () { var out = JSON.stringify(__pending); __pending = []; return out; };
var __deliver = function (id, resultJson) {
  var waiting = __waiting[id]; delete __waiting[id];
  if (!waiting) return;
  var parsed = JSON.parse(resultJson);
  if (parsed && parsed.error) waiting.reject(new Error(String(parsed.error))); else waiting.resolve(parsed);
};
var __finish = function () {
  return JSON.stringify({ done: __done, error: __error, variables: __vars, request: __request, logs: __logs, assertions: __asserts, skipped: __skipped });
};
var __run = function (fn) {
  fn().then(function () { __done = true; }, function (e) { __done = true; __error = String(e && e.message ? e.message : e).slice(0, 500); });
};
`;
}

/** The user's code, wrapped so it can use await. It is only ever evaluated inside the sandbox context. */
function wrapUserSource(source) {
  return `__run(async function () {\n${source}\n});`;
}

module.exports = { bootstrapSource, wrapUserSource };
