// Finds out whether a project is a GraphQL service and which scan rule preset fits it, without running a scan.
//
//   detectGraphql({ files, buildFiles }) -> { detected, stack, presetId, name, confidence, reason, signals, candidates }
//     files:      [{ path, text }]  source, schema and config files of ONE project (paths relative, "/" separators)
//     buildFiles: [{ path, text }]  pom.xml, build.gradle(.kts), package.json of the project
//
// Evidence, strongest first: a source import or annotation (it is in use), a build dependency (it is installed), a
// configuration key, and finally schema files alone (any server). Nothing here throws: unreadable text is simply no evidence.
// The result is a suggestion. The scan uses it when the user has not chosen GraphQL rules, and asks before replacing a
// choice the user made.

const STACKS = {
  dgs: { presetId: 'graphql-dgs', name: 'GraphQL · Netflix DGS' },
  'spring-graphql': { presetId: 'graphql-spring', name: 'GraphQL · Spring for GraphQL' },
  nestjs: { presetId: 'graphql-nestjs', name: 'GraphQL · NestJS' },
  kotlin: { presetId: 'graphql-kotlin', name: 'GraphQL · Kotlin (best effort)' },
  sdl: { presetId: 'graphql-sdl', name: 'GraphQL · schema files only' },
};

const SCHEMA_EXTENSIONS = ['.graphqls', '.graphql', '.gqls'];
const SOURCE_EXTENSIONS = ['.java', '.kt', '.ts'];
const BUILD_FILE = /(^|\/)(pom\.xml|build\.gradle|build\.gradle\.kts|package\.json)$/i;
const CONFIG_FILE = /(^|\/)application(-[A-Za-z0-9_.-]+)?\.(ya?ml|properties)$/i;

// Weight per kind of evidence. A stack needs only one signal, the highest total wins.
const WEIGHT = { source: 5, dependency: 3, config: 2, schema: 1 };

const RULES = [
  { stack: 'dgs', kind: 'dependency', in: 'build', pattern: /com\.netflix\.graphql\.dgs|graphql-dgs/i, label: 'Netflix DGS dependency' },
  { stack: 'dgs', kind: 'source', in: 'source', pattern: /com\.netflix\.graphql\.dgs|@Dgs(?:Component|Query|Mutation|Subscription|Data)\b/, label: 'Netflix DGS annotations' },
  { stack: 'dgs', kind: 'config', in: 'config', pattern: /(^|\n)\s*(?:dgs\.graphql\.|dgs:)/, label: 'dgs.graphql configuration' },
  { stack: 'spring-graphql', kind: 'dependency', in: 'build', pattern: /spring-boot-starter-graphql|spring-graphql\b|org\.springframework\.graphql/i, label: 'Spring for GraphQL dependency' },
  { stack: 'spring-graphql', kind: 'source', in: 'source', pattern: /org\.springframework\.graphql|@(?:QueryMapping|MutationMapping|SubscriptionMapping|SchemaMapping|BatchMapping)\b/, label: 'Spring for GraphQL annotations' },
  { stack: 'spring-graphql', kind: 'config', in: 'config', pattern: /(^|\n)\s*spring\.graphql\.|(^|\n)\s*graphql:\s*(\r?\n|$)/, label: 'spring.graphql configuration' },
  { stack: 'nestjs', kind: 'dependency', in: 'build', pattern: /@nestjs\/graphql/, label: '@nestjs/graphql dependency' },
  { stack: 'nestjs', kind: 'source', in: 'source', pattern: /@nestjs\/graphql/, label: 'NestJS GraphQL imports' },
  { stack: 'kotlin', kind: 'dependency', in: 'build', pattern: /graphql-kotlin|com\.expediagroup\.graphql/i, label: 'GraphQL Kotlin dependency' },
  { stack: 'kotlin', kind: 'source', in: 'source', pattern: /com\.expediagroup\.graphql/, label: 'GraphQL Kotlin classes' },
];

const extensionOf = (p) => { const dot = String(p).lastIndexOf('.'); return dot === -1 ? '' : String(p).slice(dot).toLowerCase(); };
const textOf = (f) => (f && typeof f.text === 'string' ? f.text.replace(/^﻿/, '') : '');
const pathOf = (f) => String((f && f.path) || '').replace(/\\/g, '/');

/** Whether a file name is one the detector reads (schema files, config files, build files and the usual source files). */
function isCandidateFile(name) {
  const ext = extensionOf(name);
  return SCHEMA_EXTENSIONS.includes(ext) || SOURCE_EXTENSIONS.includes(ext) || CONFIG_FILE.test(name) || BUILD_FILE.test(name);
}

function detectGraphql(input) {
  const files = Array.isArray(input && input.files) ? input.files : [];
  const buildFiles = Array.isArray(input && input.buildFiles) ? input.buildFiles : [];
  const scores = new Map();
  const signals = [];
  const add = (stack, kind, label, file) => {
    scores.set(stack, (scores.get(stack) || 0) + WEIGHT[kind]);
    if (!signals.some((s) => s.stack === stack && s.kind === kind && s.label === label)) signals.push({ stack, kind, label, file });
  };

  const builds = [...buildFiles, ...files.filter((f) => BUILD_FILE.test(pathOf(f)))];
  for (const f of builds) {
    const text = textOf(f);
    for (const rule of RULES) if (rule.in === 'build' && rule.pattern.test(text)) add(rule.stack, rule.kind, rule.label, pathOf(f));
  }
  const schemaFiles = [];
  for (const f of files) {
    const p = pathOf(f);
    const ext = extensionOf(p);
    if (SCHEMA_EXTENSIONS.includes(ext)) { schemaFiles.push(f); continue; }
    if (BUILD_FILE.test(p)) continue;
    const text = textOf(f);
    if (CONFIG_FILE.test(p)) {
      for (const rule of RULES) if (rule.in === 'config' && rule.pattern.test(text)) add(rule.stack, rule.kind, rule.label, p);
    } else if (SOURCE_EXTENSIONS.includes(ext)) {
      for (const rule of RULES) {
        if (rule.in !== 'source' || !rule.pattern.test(text)) continue;
        // NestJS imports only count in TypeScript, the JVM stacks only in Java or Kotlin.
        if (rule.stack === 'nestjs' ? ext === '.ts' : ext !== '.ts') add(rule.stack, rule.kind, rule.label, p);
      }
    }
  }
  if (schemaFiles.length > 0) add('sdl', 'schema', `${schemaFiles.length} GraphQL schema file${schemaFiles.length === 1 ? '' : 's'}`, pathOf(schemaFiles[0]));

  // A real stack beats "schema files only": every preset reads the schema, so a framework hint only adds detail.
  const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1]);
  const specific = ranked.filter(([stack]) => stack !== 'sdl');
  const top = specific.length > 0 ? specific[0] : ranked[0];
  if (!top) return { detected: false, stack: null, presetId: null, name: '', confidence: 'none', score: 0, reason: '', signals: [], candidates: [] };

  const [stack, score] = top;
  const own = signals.filter((s) => s.stack === stack);
  const kinds = new Set(own.map((s) => s.kind));
  const hasSchema = schemaFiles.length > 0;
  const confidence = kinds.has('source') && (kinds.has('dependency') || kinds.has('config') || hasSchema) ? 'high' : kinds.has('source') || kinds.has('dependency') ? 'medium' : 'low';
  return {
    detected: true,
    stack,
    presetId: STACKS[stack].presetId,
    name: STACKS[stack].name,
    confidence,
    score,
    reason: `Found ${own.map((s) => s.label).join(', ')}.`,
    signals,
    candidates: ranked.map(([s, n]) => ({ stack: s, presetId: STACKS[s].presetId, name: STACKS[s].name, score: n })),
  };
}

/** The stack a GraphQL rule set was written for, from its resolver markers. */
function stackOfRules(rules) {
  if (!rules || rules.kind !== 'graphql') return null;
  const ops = ((rules.resolvers && rules.resolvers.operations) || []).map((o) => o && o.annotation).filter(Boolean);
  const exts = (rules.resolvers && rules.resolvers.fileExtensions) || [];
  if (!rules.resolvers) return 'sdl';
  if (ops.includes('DgsQuery')) return 'dgs';
  if (ops.includes('QueryMapping')) return 'spring-graphql';
  if (ops.includes('Query') && exts.includes('.ts')) return 'nestjs';
  // Only a set with no operation markers and Kotlin sources is the Kotlin preset; any other set is the user's own.
  if (ops.length === 0 && exts.includes('.kt')) return 'kotlin';
  return null;
}

module.exports = { detectGraphql, stackOfRules, isCandidateFile, STACKS, SCHEMA_EXTENSIONS, SOURCE_EXTENSIONS, BUILD_FILE, CONFIG_FILE };
