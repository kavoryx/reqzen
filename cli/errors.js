'use strict';
// Exit codes (step S44): 0 ok, 1 a test failed, 2 drift, 3 configuration problem, 4 blocked by policy.
const EXIT = Object.freeze({ OK: 0, FAILED: 1, DRIFT: 2, CONFIG: 3, POLICY: 4 });
class ConfigError extends Error { constructor(message) { super(message); this.name = 'ConfigError'; this.exitCode = EXIT.CONFIG; } }
class PolicyError extends Error { constructor(message, reasons = []) { super(message); this.name = 'PolicyError'; this.exitCode = EXIT.POLICY; this.reasons = reasons; } }
module.exports = { EXIT, ConfigError, PolicyError };
