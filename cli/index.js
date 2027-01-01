#!/usr/bin/env node
'use strict';
// reqzen: the command line (step S44). It reuses the desktop libraries; there is no second scanner, planner, policy or send path.
//   reqzen scan <path> [--rules preset] [--out snapshot.json]
//   reqzen run <flow.json> --catalog snapshot.json --env <name> [--var k=v] [--data rows.csv] [--allow-write --allow-env a,b]
//   reqzen drift <baseline.json> <current.json> [--fail-on breaking|any|none]
//   reqzen mcp
// Exit codes: 0 ok, 1 a test failed, 2 drift, 3 configuration problem, 4 blocked by policy.
// Output goes to stdout (or --out); problems and notes go to stderr. Everything printed is redacted.
const fs = require('node:fs');
const path = require('node:path');
const { parse, UsageError } = require('./args');
const { EXIT, ConfigError, PolicyError } = require('./errors');
const { createRedactor } = require('./redact');
const output = require('./output');

const HELP = `reqzen ${require('../package.json').version}

Usage:
  reqzen scan <path...> [--rules spring|nestjs|fastapi|express|flask|django] [--graphql-rules preset] [--service name] [--out snapshot.json]
  reqzen run <flow.json|collection.json> --catalog snapshot.json --env <name> [--flow name] [--var name=value] [--data rows.csv]
             [--env-file envs.json] [--allow-write] [--allow-env name,...] [--no-auth]
  reqzen drift <baseline.json> <current.json> [--fail-on breaking|any|none]
  reqzen mcp

Common options:
  --format human|json|junit   how to print the report (default human)
  --out file                  write the report to a file instead of the screen (scan: the snapshot is written here)
  --help, --version

The access token comes only from REQZEN_TOKEN or REQZEN_TOKEN_<ENVIRONMENT>. It is never read from an option and never printed.
Flows that change data need --allow-write and an environment on the --allow-env list. Production is blocked unless it is on that list.
Exit codes: 0 ok, 1 a test failed, 2 drift, 3 configuration problem, 4 blocked by policy.
`;

const COMMANDS = {
  scan: () => require('./commands/scan').scan,
  run: () => require('./commands/run').run,
  drift: () => require('./commands/drift').drift,
  mcp: () => require('./commands/mcp').mcp,
};

async function main(argv, io = {}) {
  const env = io.env || process.env;
  const stdout = io.stdout || process.stdout;
  const stderr = io.stderr || process.stderr;
  const cwd = io.cwd || process.cwd();
  let redactor = createRedactor([]);
  const fail = (message, exit) => { stderr.write(`${redactor.text(message)}\n`); return exit; };
  try {
    const { command, positional, flags } = parse(argv);
    if (flags.version) { stdout.write(`${require('../package.json').version}\n`); return EXIT.OK; }
    if (flags.help || command === '' || command === 'help') { stdout.write(HELP); return command === '' && !flags.help ? EXIT.CONFIG : EXIT.OK; }
    if (!COMMANDS[command]) return fail(`Unknown command "${command}". Run reqzen --help.`, EXIT.CONFIG);
    const format = flags.format || 'human';
    if (!output.FORMATS[format]) return fail(`--format must be human, json or junit.`, EXIT.CONFIG);

    const result = await COMMANDS[command]()({ positional, flags, cwd, env, stdin: io.stdin || process.stdin, stdout, stderr, transport: io.transport, now: io.now });
    if (result.raw) return result.exit;
    redactor = createRedactor(result.secrets || []);
    const text = output.render(format, result.report, redactor);
    // Exactly one final newline: JUnit text already ends with one, human and JSON text do not.
    const printed = text.endsWith('\n') ? text : `${text}\n`;
    if (flags.out && command !== 'scan') fs.writeFileSync(path.resolve(cwd, flags.out), printed, { encoding: 'utf8', mode: 0o644 });
    else stdout.write(printed);
    return result.exit;
  } catch (error) {
    if (error instanceof UsageError || error instanceof ConfigError) return fail(error.message, EXIT.CONFIG);
    if (error instanceof PolicyError) return fail(`${error.message}${error.reasons.length ? `\n${error.reasons.join('\n')}` : ''}`, EXIT.POLICY);
    return fail(`Something went wrong: ${error instanceof Error ? error.message : 'unknown error'}`, EXIT.CONFIG);
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}

module.exports = { main, HELP };
