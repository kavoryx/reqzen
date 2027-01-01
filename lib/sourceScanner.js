const fs = require('fs');
const path = require('path');
const { stableId } = require('./openapi');
const { scanControllerSource, stripComments, stringConstants } = require('./controllerScanner');
const { SPRING, NESTJS, DEFAULT_VERSION_PATTERN, activeRules } = require('./scanRules');

const SOURCE_EXTENSIONS = ['.java', '.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.py'];
const HTTP_METHODS = new Set(['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS']);
const CONTROLLER_RULES = new Set([JSON.stringify(activeRules(SPRING)), JSON.stringify(activeRules(NESTJS))]);

/** A reader for a plain file next to the one being scanned (views.py beside urls.py). Only a bare file name is accepted; a path is refused. */
function readNearFile(abs) {
  return (name) => {
    try {
      if (path.basename(String(name)) !== String(name)) return '';
      const file = path.join(path.dirname(abs), name);
      return fs.statSync(file).size > 512 * 1024 ? '' : fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    } catch { return ''; }
  };
}

/** String constants of every Java and Kotlin file of a project ({ abs }[]), so a path written as Paths.ITEMS is read when the constant lives in another file. */
function collectProjectConstants(files) {
  let constants = {};
  for (const f of files || []) {
    if (!/\.(?:java|kt)$/i.test(f.abs)) continue;
    try {
      if (fs.statSync(f.abs).size > 512 * 1024) continue;
      const text = fs.readFileSync(f.abs, 'utf8');
      if (/\bstatic\s+final\b|\bconst\s+val\b|\bfinal\s+static\b/.test(text)) constants = stringConstants(stripComments(text).clean, constants);
    } catch { /* an unreadable file adds no constants */ }
  }
  return constants;
}

function isBuiltInRules(rules) {
  return CONTROLLER_RULES.has(JSON.stringify(rules));
}

function sourceExtensions(rules) {
  const extensions = isBuiltInRules(rules) ? SOURCE_EXTENSIONS : [];
  return [...new Set([...extensions, ...(rules.fileExtensions || [])])];
}

function joinPaths(prefix, route) {
  return `/${[prefix, route].map((part) => String(part || '').replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/')}`;
}

function languageFor(file) {
  const ext = path.extname(String(file || '')).toLowerCase();
  return ({
    '.java': 'Java',
    '.js': 'JavaScript',
    '.jsx': 'JavaScript',
    '.mjs': 'JavaScript',
    '.cjs': 'JavaScript',
    '.ts': 'TypeScript',
    '.tsx': 'TypeScript',
    '.py': 'Python',
  })[ext] || '';
}

function readCall(source, open) {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    const c = source[i];
    if (c === '"' || c === "'" || c === '`') {
      const quote = c;
      i++;
      while (i < source.length && source[i] !== quote) {
        if (source[i] === '\\') i++;
        i++;
      }
    } else if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return { args: source.slice(open + 1, i), end: i };
  }
  return null;
}

function readString(source, start) {
  let i = start;
  if (source[i] === 'r' && (source[i + 1] === '"' || source[i + 1] === "'")) i++;
  const quote = source[i];
  if (quote !== '"' && quote !== "'" && quote !== '`') return null;
  let value = '';
  for (i++; i < source.length; i++) {
    if (source[i] === '\\') {
      if (i + 1 >= source.length) return null;
      value += source[++i];
    } else if (source[i] === quote) {
      if (quote === '`' && value.includes('${')) return null;
      return { value, end: i + 1 };
    } else {
      value += source[i];
    }
  }
  return null;
}

function normalisePath(value) {
  let route = String(value || '').trim();
  route = route.replace(/<(?:(?:[A-Za-z_]\w*):)?([A-Za-z_]\w*)>/g, '{$1}');
  route = route.replace(/:(\w+)\??(?=[/}]|$)/g, '{$1}');
  route = route.replace(/\/+/g, '/');
  if (!route.startsWith('/')) route = `/${route}`;
  if (route.length > 1) route = route.replace(/\/+$/, '');
  return route || '/';
}

function cleanDocumentation(text) {
  return String(text || '')
    .replace(/^\s*(?:\/\*\*?|\*\/)\s*/, '')
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.replace(/^\s*(?:\*\s?|\/\/\s?|#\s?)/, '').trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .slice(0, 1200);
}

function humanizeName(value) {
  const words = String(value || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return words ? `${words[0].toUpperCase()}${words.slice(1)}` : '';
}

function leadingDocumentation(source, offset) {
  const before = String(source || '').slice(0, Math.max(0, offset));
  const block = before.match(/\/\*\*?([\s\S]*?)\*\/\s*$/);
  if (block) return cleanDocumentation(block[1]);
  const lines = before.match(/(?:^\s*\/\/[^\n]*(?:\n|$))+$/m);
  return lines ? cleanDocumentation(lines[0]) : '';
}

function pythonFunctionDocumentation(source, offset) {
  const leading = leadingDocumentation(source, offset);
  const functionTail = String(source || '').slice(Math.max(0, offset));
  const match = functionTail.match(/^[\s\S]{0,500}?\)\s*(?:->[^:]+)?\s*:\s*(?:\r?\n\s*)("""|''')([\s\S]*?)\1/);
  return cleanDocumentation(match ? match[2] : leading);
}

function routeDocumentation({ method, path, functionName, framework, documented }) {
  const sourceText = cleanDocumentation(documented);
  const named = humanizeName(functionName);
  const action = { GET: 'Get', POST: 'Create', PUT: 'Replace', PATCH: 'Update', DELETE: 'Delete', HEAD: 'Inspect', OPTIONS: 'List options for' }[method] || method;
  const resource = path.split('/').filter((part) => part && !part.startsWith('{') && !/^v\d/i.test(part)).join(' ').replace(/[-_]+/g, ' ') || 'resource';
  const summary = sourceText
    ? sourceText.split(/(?<=[.!?])\s+/)[0].slice(0, 200)
    : named || `${action} ${resource}`;
  return {
    summary,
    description: sourceText || `${summary}. Identified from ${framework || 'route'} source for ${method} ${path}.`,
  };
}

function routeStatus(source, offset, args = '') {
  const before = String(source || '').slice(0, Math.max(0, offset)).split(/\r?\n/);
  const metadata = [];
  for (let index = before.length - 1; index >= 0; index--) {
    const line = before[index].trim();
    if (!line && metadata.length === 0) continue;
    if (!line && metadata.length > 0) break;
    if (/^(?:@|\/\/|\/\*|\*|#)/.test(line)) {
      metadata.unshift(before[index]);
      continue;
    }
    break;
  }
  const markers = `${metadata.join('\n')}\n${String(args || '')}`;
  return {
    hidden: /@(?:hidden|internal)\b/i.test(markers)
      || /\binclude_in_schema\s*=\s*false\b/i.test(markers)
      || /\b(?:x[_-]?hidden|hidden)\s*=\s*true\b/i.test(markers),
    deprecated: /@deprecated\b/i.test(markers)
      || /\bdeprecated\s*=\s*true\b/i.test(markers),
  };
}

function addRouteOperations({
  pathTemplate, methods, functionName, file, serviceName, serviceId, framework, documented = '',
  hidden = false, deprecated = false, extraParameters = [], bodyType = '',
}) {
  const route = normalisePath(pathTemplate);
  const name = functionName || `${methods[0].toLowerCase()}${route.split('/').filter(Boolean).map((part) => part.replace(/[{}]/g, '')).map((part) => part[0] ? part[0].toUpperCase() + part.slice(1) : '').join('') || 'Root'}`;
  return methods.map((httpMethod) => {
    const key = `${httpMethod} ${route}`;
    const identity = `src:${serviceName}:${file}:${name}:${key}`;
    const version = route.match(new RegExp(DEFAULT_VERSION_PATTERN));
    const pathParameters = [...route.matchAll(/\{([^}]+)\}/g)].map((match) => ({
      name: match[1],
      in: 'path',
      required: true,
      schema: (extraParameters.find((p) => p.in === 'path' && p.name === match[1]) || {}).schema || { type: 'string' },
    }));
    // Query and header parameters read from the handler; a path parameter keeps the path's own entry.
    const others = extraParameters.filter((p) => p.in !== 'path' && !pathParameters.some((q) => q.name === p.name && q.in === p.in));
    const documentation = routeDocumentation({ method: httpMethod, path: route, functionName: name, framework, documented });
    const operation = {
      operationId: name,
      summary: documentation.summary,
      description: documentation.description,
      tags: [name],
      parameters: [...pathParameters, ...others],
      responses: { 200: { description: 'OK' } },
    };
    // Only methods that carry a body get one; a GET handler that happens to read req.body is not offered a body.
    if (bodyType && !['GET', 'HEAD', 'DELETE', 'OPTIONS'].includes(httpMethod)) {
      operation.requestBody = { required: true, content: { 'application/json': { schema: { type: 'object', 'x-source-type': bodyType === true ? 'object' : bodyType } } } };
    }
    return {
      operationId: stableId(identity),
      revisionId: stableId(`src-rev:${identity}`),
      serviceId,
      serviceName,
      contractVersion: version && version[1] ? version[1] : '',
      httpMethod,
      pathTemplate: route,
      visibility: hidden ? 'HIDDEN' : 'PUBLIC',
      lifecycleStatus: deprecated ? 'DEPRECATED' : 'ACTIVE',
      schemaComplete: true,
      summary: documentation.summary,
      description: documentation.description,
      definition: {
        path: route,
        method: httpMethod,
        servers: [],
        operation,
        pathParameters,
        'x-apiexplorer': {
          origin: 'SOURCE_CONTROLLER',
          visibilitySource: 'none',
          rules: framework,
          source: file,
          controller: name,
          method: name,
          framework,
          language: languageFor(file),
          schemaComplete: true,
          unresolvedTypes: [],
        },
      },
    };
  });
}

function routeMethods(args, fallback) {
  const match = String(args).match(/\bmethods\s*=\s*(?:\[([^\]]*)\]|\(([^)]*)\))/i);
  if (!match) return fallback;
  const methods = [...(match[1] || match[2]).matchAll(/['"]([A-Za-z]+)['"]/g)]
    .map((m) => m[1].toUpperCase())
    .filter((method) => HTTP_METHODS.has(method));
  return methods.length ? [...new Set(methods)] : fallback;
}


const PY_BODY_METHODS = new Set(['POST', 'PUT', 'PATCH']);
const PY_SCALAR = /^(?:str|int|float|bool|UUID|date|datetime|Decimal|bytes)$/;
const PY_SKIP_NAMES = new Set(['self', 'cls', 'request', 'response', 'db', 'session', 'background_tasks', 'req', 'res']);

function splitTopLevel(text) {
  const out = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") quote = c;
    else if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (c === ',' && depth === 0) { out.push(text.slice(start, i)); start = i + 1; }
  }
  if (text.slice(start).trim()) out.push(text.slice(start));
  return out.map((part) => part.trim()).filter(Boolean);
}

function jsonSchemaFor(annotation) {
  const inner = String(annotation || '').replace(/^Optional\[(.*)\]$/, '$1').replace(/^Annotated\[\s*([^,]+),[\s\S]*\]$/, '$1').trim();
  if (/^(?:int|number)$/.test(inner)) return { type: 'integer' };
  if (/^(?:float|Decimal)$/.test(inner)) return { type: 'number' };
  if (/^bool$/.test(inner)) return { type: 'boolean' };
  return { type: 'string' };
}

/**
 * Parameters and request body a FastAPI handler declares in its signature.
 * Path parameters take their type from the annotation; a scalar that is not in the path is a query parameter (optional when it has a
 * default); Query(), Header() and Body() say what they say; a class-typed argument (a pydantic model) is the body. Depends() is not a parameter.
 */
function fastapiSignature(clean, functionOffset, pathNames) {
  const open = clean.indexOf('(', functionOffset);
  const call = open === -1 ? null : readCall(clean, open);
  const out = { parameters: [], bodyType: '' };
  if (!call) return out;
  for (const part of splitTopLevel(call.args)) {
    const m = /^\*{0,2}([A-Za-z_]\w*)\s*(?::\s*([^=]+?))?\s*(?:=\s*([\s\S]+))?$/.exec(part);
    if (!m) continue;
    const [, name, annotationRaw = '', defaultValue = ''] = m;
    const annotation = annotationRaw.trim();
    if (PY_SKIP_NAMES.has(name) || /\b(?:Depends|Security|Cookie|Form|File)\s*\(/.test(defaultValue) || /\b(?:Request|Response|Session|BackgroundTasks|UploadFile|WebSocket)\b/.test(annotation)) continue;
    const hasDefault = defaultValue.trim() !== '';
    const marker = /^(Query|Header|Body|Path)\s*\(\s*([\s\S]*)\)\s*$/.exec(defaultValue.trim());
    const requiredInMarker = marker ? /^(?:\.\.\.|Ellipsis)\s*(?:,|$)/.test(marker[2].trim()) || marker[2].trim() === '' || /\bdefault\s*=\s*\.\.\./.test(marker[2]) : !hasDefault;
    const base = annotation.replace(/^Optional\[(.*)\]$/, '$1').replace(/^Annotated\[\s*([^,]+),[\s\S]*\]$/, '$1').trim();
    if (pathNames.includes(name)) { out.parameters.push({ name, in: 'path', required: true, schema: jsonSchemaFor(annotation) }); continue; }
    if (marker && marker[1] === 'Body') { out.bodyType = base || true; continue; }
    if (marker && marker[1] === 'Header') {
      const alias = /\balias\s*=\s*["']([^"']+)["']/.exec(marker[2]);
      out.parameters.push({ name: alias ? alias[1] : name.replace(/_/g, '-'), in: 'header', required: requiredInMarker, schema: jsonSchemaFor(annotation) });
      continue;
    }
    if (marker && marker[1] === 'Query') { out.parameters.push({ name, in: 'query', required: requiredInMarker, schema: jsonSchemaFor(annotation) }); continue; }
    if (marker && marker[1] === 'Path') continue;
    if (PY_SCALAR.test(base) || base === '') { out.parameters.push({ name, in: 'query', required: !hasDefault && !/^Optional\[/.test(annotation), schema: jsonSchemaFor(annotation) }); continue; }
    if (/^(?:dict|Dict|list|List)\b/.test(base) || /^[A-Z]\w*$/.test(base)) out.bodyType = base.replace(/^(?:List|list)\[(.*)\]$/, '$1');
  }
  return out;
}

/** The text of a Python function body: from its def to the next top-level def or decorator. */
function pythonBody(clean, functionOffset) {
  const rest = clean.slice(functionOffset);
  const next = rest.slice(1).search(/\n(?:@|def |async def |class )/);
  return next === -1 ? rest : rest.slice(0, next + 1);
}

/** Query parameters, headers and a JSON body that a Flask handler reads from the request object. */
function flaskRequestUse(body) {
  const parameters = [];
  const seen = new Set();
  const add = (name, where, required = false) => { const key = `${where}:${name}`; if (!seen.has(key)) { seen.add(key); parameters.push({ name, in: where, required, schema: { type: 'string' } }); } };
  for (const m of body.matchAll(/request\s*\.\s*args\s*(?:\.\s*get(?:list)?\s*\(\s*|\[\s*)["']([^"']+)["']/g)) add(m[1], 'query');
  for (const m of body.matchAll(/request\s*\.\s*headers\s*(?:\.\s*get\s*\(\s*|\[\s*)["']([^"']+)["']/g)) add(m[1], 'header');
  const json = /request\s*\.\s*(?:get_json\s*\(|json\b)/.test(body);
  return { parameters, bodyType: json ? true : '' };
}

/** The block of a JavaScript handler: an inline function after the path, or a named function defined in the same file. */
function jsHandlerText(clean, call, string, functionName) {
  const inline = call.args.slice(string.end);
  if (/=>|function\b/.test(inline)) return inline;
  if (!functionName) return inline;
  const name = functionName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const def = new RegExp(`(?:function\\s+${name}\\s*\\(|(?:const|let|var)\\s+${name}\\s*=\\s*(?:async\\s*)?(?:function\\b[^(]*\\(|\\([^)]*\\)\\s*=>|[A-Za-z_$][\\w$]*\\s*=>))`).exec(clean);
  if (!def) return inline;
  const open = clean.indexOf('{', def.index);
  if (open === -1) return inline;
  let depth = 0;
  for (let i = open; i < clean.length; i++) {
    if (clean[i] === '{') depth++;
    else if (clean[i] === '}' && --depth === 0) return clean.slice(open, i + 1);
  }
  return clean.slice(open);
}

/** Query parameters, headers and a body that an Express handler reads from req. */
function expressRequestUse(text) {
  const parameters = [];
  const seen = new Set();
  const add = (name, where) => { const key = `${where}:${name}`; if (name && !seen.has(key)) { seen.add(key); parameters.push({ name, in: where, required: false, schema: { type: 'string' } }); } };
  for (const m of text.matchAll(/\breq\s*\.\s*query\s*(?:\.\s*([A-Za-z_$][\w$]*)|\[\s*["']([^"']+)["']\s*\])/g)) add(m[1] || m[2], 'query');
  for (const m of text.matchAll(/(?:const|let|var)\s*\{([^}]*)\}\s*=\s*req\s*\.\s*query\b/g)) for (const part of m[1].split(',')) add(part.split(':')[0].split('=')[0].trim(), 'query');
  for (const m of text.matchAll(/\breq\s*\.\s*(?:get|header)\s*\(\s*["']([^"']+)["']\s*\)/g)) add(m[1], 'header');
  for (const m of text.matchAll(/\breq\s*\.\s*headers\s*\[\s*["']([^"']+)["']\s*\]/g)) add(m[1], 'header');
  return { parameters, bodyType: /\breq\s*\.\s*body\b|=\s*req\s*\.\s*body\b|\}\s*=\s*req\s*\.\s*body\b/.test(text) ? true : '' };
}


/** "<int:pk>" and "<slug>" in a Django route become {pk} and {slug}; a regular expression route keeps its named groups. */
function djangoRoute(route, isRegex) {
  let text = String(route);
  if (isRegex) {
    text = text.replace(/^\^/, '').replace(/\$$/, '').replace(/\(\?P<(\w+)>[^)]*\)/g, '{$1}').replace(/\\([/.-])/g, '$1').replace(/[?*+]$/, '');
  } else {
    text = text.replace(/<(?:\w+:)?(\w+)>/g, '{$1}');
  }
  return `/${text.replace(/^\/+/, '')}`;
}

/** The HTTP methods a Django view allows, read from its decorators or (for a class) the methods it defines; null when the view is not found. */
function djangoViewMethods(viewsText, viewName) {
  if (!viewsText || !viewName) return null;
  const name = viewName.replace(/\.as_view\(.*$/, '').split('.').pop();
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const cls = new RegExp(`^class\\s+${esc}\\s*\\([^)]*\\)\\s*:`, 'm').exec(viewsText);
  if (cls) {
    const rest = viewsText.slice(cls.index + cls[0].length);
    const end = rest.search(/\n(?:class |def |@|\S)/);
    const body = end === -1 ? rest : rest.slice(0, end);
    const found = [...body.matchAll(/^\s+(?:async\s+)?def\s+(get|post|put|patch|delete)\s*\(/gm)].map((m) => m[1].toUpperCase());
    return found.length ? found : null;
  }
  const fn = new RegExp(`((?:^[ \\t]*@[^\\n]*\\n)*)^(?:async\\s+)?def\\s+${esc}\\s*\\(`, 'm').exec(viewsText);
  if (!fn) return null;
  const decorators = fn[1] || '';
  const list = /@(?:require_http_methods|api_view)\s*\(\s*[\[(]([^\])]*)[\])]/.exec(decorators);
  if (list) return [...list[1].matchAll(/['"]([A-Za-z]+)['"]/g)].map((m) => m[1].toUpperCase()).filter((m) => HTTP_METHODS.has(m));
  if (/@require_POST\b/.test(decorators)) return ['POST'];
  if (/@require_GET\b/.test(decorators) || /@require_safe\b/.test(decorators)) return ['GET'];
  return ['GET'];
}

/** What a Django view reads from the request: query parameters, headers, and a JSON body. */
function djangoRequestUse(viewsText, viewName) {
  const none = { parameters: [], bodyType: '' };
  if (!viewsText || !viewName) return none;
  const name = viewName.replace(/\.as_view\(.*$/, '').split('.').pop();
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const at = new RegExp(`^(?:async\\s+)?def\\s+${esc}\\s*\\(|^class\\s+${esc}\\b`, 'm').exec(viewsText);
  if (!at) return none;
  const rest = viewsText.slice(at.index + 1);
  const end = rest.search(/\n(?:class |def |async def |@)/);
  const body = end === -1 ? rest : rest.slice(0, end);
  const parameters = [];
  const seen = new Set();
  const add = (n, where) => { const key = `${where}:${n}`; if (!seen.has(key)) { seen.add(key); parameters.push({ name: n, in: where, required: false, schema: { type: 'string' } }); } };
  for (const m of body.matchAll(/request\s*\.\s*GET\s*(?:\.\s*get(?:list)?\s*\(\s*|\[\s*)["']([^"']+)["']/g)) add(m[1], 'query');
  for (const m of body.matchAll(/request\s*\.\s*headers\s*(?:\.\s*get\s*\(\s*|\[\s*)["']([^"']+)["']/g)) add(m[1], 'header');
  return { parameters, bodyType: /json\.loads\s*\(\s*request\.body|request\s*\.\s*data\b|request\s*\.\s*POST\b/.test(body) ? true : '' };
}

/** Django urls.py: path() / re_path() entries of urlpatterns. Methods and request use come from views.py next to it when it can be read. */
function djangoRoutes(source, context) {
  const clean = stripPythonComments(source);
  const searchable = maskQuotedStrings(clean);
  const operations = [];
  const controllers = [];
  const problems = [];
  if (!/\burlpatterns\b/.test(searchable)) return { controllers, operations, problems };
  const viewsText = typeof context.readNear === 'function' ? context.readNear('views.py') : '';
  const routeRe = /\b(path|re_path|url)\s*\(/g;
  let match;
  while ((match = routeRe.exec(searchable)) !== null) {
    const call = readCall(clean, routeRe.lastIndex - 1);
    if (!call) continue;
    const string = readString(call.args, call.args.search(/\S/));
    if (!string) continue;
    const parts = splitTopLevel(call.args);
    const view = (parts[1] || '').trim();
    routeRe.lastIndex = call.end + 1;
    if (/^include\s*\(/.test(view)) {
      problems.push(`${string.value}: include() is not followed; the routes it brings in are found in their own urls.py, without this prefix.`);
      continue;
    }
    const viewName = view.replace(/\.as_view\s*\([\s\S]*$/, '');
    const methods = djangoViewMethods(viewsText, view) || ['GET'];
    if (!djangoViewMethods(viewsText, view)) problems.push(`${string.value}: the view ${viewName || 'is not named'} was not found next to urls.py, GET is assumed.`);
    const regex = match[1] !== 'path';
    const route = djangoRoute(string.value, regex);
    const used = djangoRequestUse(viewsText, view);
    const functionName = viewName.split('.').pop();
    if (functionName) controllers.push(functionName);
    const converters = new Map([...string.value.matchAll(/<(\w+):(\w+)>/g)].map((m) => [m[2], m[1]]));
    const typed = [...route.matchAll(/\{([^}]+)\}/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: ['int'].includes(converters.get(m[1])) ? 'integer' : 'string' } }))
      .map((p) => ({ ...p, schema: { type: p.schema.type } }));
    operations.push(...addRouteOperations({
      pathTemplate: route,
      methods,
      functionName,
      file: context.file,
      serviceName: context.serviceName,
      serviceId: context.serviceId,
      framework: context.framework,
      extraParameters: [...typed, ...used.parameters],
      bodyType: used.bodyType,
    }));
  }
  return { controllers, operations, problems };
}

function pythonRoutes(source, context) {
  const clean = stripPythonComments(source);
  const searchable = maskQuotedStrings(clean);
  const operations = [];
  const controllers = [];
  const routeRe = /@([\w.]+)\s*\.\s*(get|post|put|delete|patch|head|options|api_route|route)\s*\(/gi;
  let match;
  while ((match = routeRe.exec(searchable)) !== null) {
    const call = readCall(clean, routeRe.lastIndex - 1);
    if (!call) continue;
    const string = readString(call.args, call.args.search(/\S/));
    if (!string) continue;
    const methodName = clean.slice(call.end + 1).match(/\b(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/);
    const functionName = methodName ? methodName[1] : '';
    const functionOffset = methodName ? call.end + 1 + methodName.index + methodName[0].indexOf('def') : call.end + 1;
    if (functionName) controllers.push(functionName);
    const receiver = match[1].split('.').pop();
    const router = new RegExp(`\\b${receiver.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*=\\s*(?:APIRouter|Blueprint)\\s*\\(`).exec(clean);
    let prefix = '';
    if (router) {
      const init = readCall(clean, router.index + router[0].lastIndexOf('('));
      const prefixArg = init && init.args.match(/\b(?:prefix|url_prefix)\s*=\s*/);
      if (prefixArg) {
        const prefixValue = readString(init.args, prefixArg.index + prefixArg[0].length);
        if (prefixValue) prefix = prefixValue.value;
      }
    }
    const annotation = match[2].toLowerCase();
    const methods = annotation === 'route' || annotation === 'api_route'
      ? routeMethods(call.args, ['GET'])
      : [annotation.toUpperCase()];
    const status = routeStatus(source, match.index, call.args);
    const joined = joinPaths(prefix, string.value);
    const pathNames = [...normalisePath(joined).matchAll(/\{([^}]+)\}/g)].map((x) => x[1]);
    let used = { parameters: [], bodyType: '' };
    if (functionName && context.framework === 'FastAPI') used = fastapiSignature(clean, functionOffset, pathNames);
    else if (functionName && context.framework === 'Flask') used = flaskRequestUse(pythonBody(clean, functionOffset));
    operations.push(...addRouteOperations({
      pathTemplate: joined,
      methods,
      extraParameters: used.parameters,
      bodyType: used.bodyType,
      functionName,
      file: context.file,
      serviceName: context.serviceName,
      serviceId: context.serviceId,
      framework: context.framework,
      documented: pythonFunctionDocumentation(source, functionOffset),
      ...status,
    }));
    routeRe.lastIndex = call.end + 1;
  }
  return { controllers, operations, problems: [] };
}

function stripPythonComments(source) {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    const triple = source.slice(i, i + 3);
    if (triple === '"""' || triple === "'''") {
      const end = source.indexOf(triple, i + 3);
      const stop = end < 0 ? source.length : end + 3;
      out += source.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop;
    } else if (c === '"' || c === "'") {
      const quote = c;
      let end = i + 1;
      while (end < source.length && source[end] !== quote && source[end] !== '\n') {
        end += source[end] === '\\' ? 2 : 1;
      }
      out += source.slice(i, end + 1);
      i = end + 1;
    } else if (c === '#') {
      const end = source.indexOf('\n', i);
      const stop = end < 0 ? source.length : end;
      out += ' '.repeat(stop - i);
      i = stop;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

function maskQuotedStrings(source) {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const quote = source[i];
    if (quote !== '"' && quote !== "'" && quote !== '`') {
      out += quote;
      i++;
      continue;
    }
    const triple = source.slice(i, i + 3) === quote.repeat(3);
    const marker = triple ? quote.repeat(3) : quote;
    const start = i;
    i += marker.length;
    while (i < source.length) {
      if (source[i] === '\\') {
        i += 2;
      } else if (source.slice(i, i + marker.length) === marker) {
        i += marker.length;
        break;
      } else {
        i++;
      }
    }
    out += source.slice(start, i).replace(/[^\n]/g, ' ');
  }
  return out;
}

function receiverAllowed(receiver, framework) {
  if (/^(app|router|server|api|bp|blueprint)$/i.test(receiver) || /(?:router|routes)$/i.test(receiver)) return true;
  return framework === 'Express' && !/^(axios|fetch|client|http|request)$/i.test(receiver);
}

function javascriptRoutes(source, context) {
  const clean = stripComments(source).clean;
  const searchable = maskQuotedStrings(clean);
  const operations = [];
  const controllers = [];
  const routeRe = /\b([A-Za-z_$][\w$]*)\s*\.\s*(get|post|put|delete|patch|head|options)\s*\(/gi;
  let match;
  while ((match = routeRe.exec(searchable)) !== null) {
    if (!receiverAllowed(match[1], context.framework)) continue;
    const call = readCall(clean, routeRe.lastIndex - 1);
    if (!call) continue;
    const string = readString(call.args, call.args.search(/\S/));
    if (!string) continue;
    const inlineName = clean.slice(call.end + 1).match(/^\s*(?:async\s*)?(?:function\s+)?([A-Za-z_$][\w$]*)\s*(?:,|\))/);
    const handlerName = call.args.slice(string.end).match(/^\s*,\s*(?:async\s*)?(?:function\s+)?([A-Za-z_$][\w$]*)\s*(?:,|$)/);
    const functionName = handlerName ? handlerName[1] : inlineName ? inlineName[1] : '';
    if (functionName) controllers.push(functionName);
    const status = routeStatus(source, match.index, call.args);
    const used = expressRequestUse(jsHandlerText(clean, call, string, functionName));
    operations.push(...addRouteOperations({
      pathTemplate: string.value,
      methods: [match[2].toUpperCase()],
      extraParameters: used.parameters,
      bodyType: used.bodyType,
      functionName,
      file: context.file,
      serviceName: context.serviceName,
      serviceId: context.serviceId,
      framework: context.framework,
      documented: leadingDocumentation(source, match.index),
      ...status,
    }));
    routeRe.lastIndex = call.end + 1;
  }

  const chainedRouteRe = /\b([A-Za-z_$][\w$]*)\s*\.\s*route\s*\(/gi;
  while ((match = chainedRouteRe.exec(searchable)) !== null) {
    if (!receiverAllowed(match[1], context.framework)) continue;
    const call = readCall(clean, chainedRouteRe.lastIndex - 1);
    if (!call) continue;
    const string = readString(call.args, call.args.search(/\S/));
    if (!string) continue;
    const tail = clean.slice(call.end + 1);
    const methodRe = /^\s*\.\s*(get|post|put|delete|patch|head|options)\s*\(/i;
    const methods = [];
    let offset = 0;
    while (offset < tail.length) {
      const method = methodRe.exec(tail.slice(offset));
      if (!method) break;
      const methodOpen = call.end + 1 + offset + method[0].lastIndexOf('(');
      const methodCall = readCall(clean, methodOpen);
      if (!methodCall) break;
      methods.push(method[1].toUpperCase());
      offset = methodCall.end - call.end;
    }
    if (methods.length === 0) continue;
    const status = routeStatus(source, match.index, tail.slice(0, offset));
    operations.push(...addRouteOperations({
      pathTemplate: string.value,
      methods: [...new Set(methods)],
      functionName: '',
      file: context.file,
      serviceName: context.serviceName,
      serviceId: context.serviceId,
      framework: context.framework,
      documented: leadingDocumentation(source, match.index),
      ...status,
    }));
    chainedRouteRe.lastIndex = call.end + 1;
  }
  return { controllers, operations, problems: [] };
}

function frameworkFor(file, source) {
  const ext = path.extname(String(file || '')).toLowerCase();
  const text = String(source || '');
  if (ext === '.java' && /@(RestController|Controller)\b/.test(text)) return 'Spring Boot';
  if (['.ts', '.tsx', '.js', '.jsx'].includes(ext) && /@Controller\s*\(/.test(text) && /@(Get|Post|Put|Delete|Patch)\s*\(/.test(text)) return 'NestJS';
  if (['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx'].includes(ext)) {
    if (/\bexpress\s*\(|from\s+['"]express['"]|require\s*\(\s*['"]express['"]\s*\)/i.test(text)) return 'Express';
    if (/\b(?:app|router|server|api|[\w$]*(?:Router|Routes))\s*\.\s*(?:get|post|put|delete|patch|head|options|route)\s*\(/i.test(text)) return 'Express-style router';
  }
  if (ext === '.py') {
    if (/\bFastAPI\s*\(|\bfrom\s+fastapi\s+import\b|\bimport\s+fastapi\b/.test(text)) return 'FastAPI';
    if (/\bFlask\s*\(|\bfrom\s+flask\s+import\b|\bimport\s+flask\b/.test(text)) return 'Flask';
    if (/\bfrom\s+django(?:\.urls)?\s+import\b|\burlpatterns\b/.test(text)) return 'Django';
    if (/@[\w.]+\.(?:get|post|put|delete|patch|api_route|route)\s*\(/i.test(text)) return 'Python route decorators';
  }
  return '';
}

function scanSource(source, context = {}) {
  const file = String(context.file || '');
  const language = languageFor(file);
  const rules = activeRules(context.rules);
  const framework = frameworkFor(file, source);
  const scanContext = { ...context, file, framework };
  const results = [];

  if (language === 'Java') {
    results.push(scanControllerSource(source, { ...scanContext, rules: SPRING }));
  } else if (language === 'TypeScript' && framework === 'NestJS') {
    results.push(scanControllerSource(source, { ...scanContext, rules: NESTJS }));
  } else if (language === 'Python' && ['FastAPI', 'Flask', 'Python route decorators'].includes(framework)) {
    results.push(pythonRoutes(source, scanContext));
  } else if (language === 'Python' && framework === 'Django') {
    results.push(djangoRoutes(source, scanContext));
  } else if (['JavaScript', 'TypeScript'].includes(language) && ['Express', 'Express-style router'].includes(framework)) {
    results.push(javascriptRoutes(source, scanContext));
  }

  if (!isBuiltInRules(rules)) {
    results.push(scanControllerSource(source, { ...scanContext, rules }));
  }
  if (results.length === 0 && language === '') {
    results.push(scanControllerSource(source, { ...scanContext, rules }));
  }

  return {
    language,
    framework,
    controllers: [...new Set(results.flatMap((result) => result.controllers))],
    operations: results.flatMap((result) => result.operations),
    problems: results.flatMap((result) => result.problems),
  };
}

module.exports = {
  SOURCE_EXTENSIONS,
  isBuiltInRules,
  readNearFile,
  collectProjectConstants,
  sourceExtensions,
  languageFor,
  frameworkFor,
  scanSource,
  pythonRoutes,
  djangoRoutes,
  javascriptRoutes,
  normalisePath,
};
