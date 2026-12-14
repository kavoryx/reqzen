// Invocation helpers for GraphQL (step S29). Pure functions.
// A GraphQL request is always an HTTP POST, but queries are reads and mutations are writes. Confirmations
// follow what is actually sent: the document is inspected, so editing a query into a mutation cannot skip
// a confirmation that the operation type alone would not have asked for.

/** Removes comments and string contents so keywords inside them are not mistaken for operations. */
function stripNoise(text) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '#') { while (i < text.length && text[i] !== '\n' && text[i] !== '\r') i += 1; continue; }
    if (text.startsWith('"""', i)) {
      const end = text.indexOf('"""', i + 3);
      i = end === -1 ? text.length : end + 3;
      out += '""';
      continue;
    }
    if (c === '"') {
      i += 1;
      while (i < text.length && text[i] !== '"' && text[i] !== '\n') i += text[i] === '\\' ? 2 : 1;
      i += 1;
      out += '""';
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

/**
 * The operation types of the top-level operations in a document, in order.
 * An anonymous `{ ... }` is a query. Returns null when the text cannot be read as a document.
 */
function documentOperationTypes(query) {
  if (typeof query !== 'string' || query.trim() === '') return null;
  const text = stripNoise(query);
  const types = [];
  let depth = 0;
  let parens = 0;
  let i = 0;
  let expectDefinition = true;
  while (i < text.length) {
    const c = text[i];
    if (c === '(' || c === '[') { parens += 1; i += 1; continue; }
    if (c === ')' || c === ']') { parens = Math.max(0, parens - 1); i += 1; continue; }
    if (c === '{') {
      if (depth === 0 && parens === 0 && expectDefinition) types.push('query');
      depth += 1; i += 1; expectDefinition = false; continue;
    }
    if (c === '}') {
      depth -= 1;
      if (depth < 0) return null;
      if (depth === 0) expectDefinition = true;
      i += 1;
      continue;
    }
    if (depth === 0 && parens === 0 && /[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(i));
      const word = m[0];
      if (expectDefinition && (word === 'query' || word === 'mutation' || word === 'subscription')) {
        types.push(word);
        expectDefinition = false;
      }
      i += word.length;
      continue;
    }
    i += 1;
  }
  if (depth !== 0) return null;
  return types.length ? types : null;
}

/** 'mutation' | 'query' | 'subscription' for a document; any mutation wins. Unreadable documents count as mutations. */
function documentOperationType(query) {
  const types = documentOperationTypes(query);
  if (!types) return 'mutation';
  if (types.includes('mutation')) return 'mutation';
  if (types.includes('subscription')) return 'subscription';
  return 'query';
}

/** The query string of a GraphQL request body definition, or null when the run is not a GraphQL body. */
function graphqlQueryOf(body) {
  if (body && typeof body === 'object' && body.mode === 'graphql' && typeof body.query === 'string') return body.query;
  return null;
}

/**
 * The HTTP method that confirmations and policy should treat this run as.
 * REST keeps its method. GraphQL: mutation -> POST (a write), query or subscription -> GET (a read).
 */
function confirmationMethod(operation, runMethod, body) {
  const isGraphql = (operation && operation.protocol === 'graphql') || graphqlQueryOf(body) !== null;
  if (!isGraphql) return runMethod;
  const declared = operation && operation.operationType;
  const query = graphqlQueryOf(body);
  if (declared === 'mutation') return 'POST';
  if (query === null) return 'POST'; // a GraphQL operation sent with some other body: cannot be inspected, treat as a write
  return documentOperationType(query) === 'mutation' ? 'POST' : 'GET';
}

/** The operation type to record in history: what the sent document is, falling back to the declared type. */
function effectiveOperationType(operation, body) {
  const query = graphqlQueryOf(body);
  const declared = operation && operation.operationType;
  if (query === null) return declared || 'query';
  const actual = documentOperationType(query);
  return declared === 'mutation' || actual === 'mutation' ? 'mutation' : actual;
}

/** The name of the operation when the document holds exactly one named operation, else ''. Servers need it only when there are several. */
function singleOperationName(query) {
  const types = documentOperationTypes(query);
  if (!types || types.length !== 1) return '';
  const m = /(?:^|[}\s])(?:query|mutation|subscription)\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(stripNoise(query));
  return m ? m[1] : '';
}

module.exports = { singleOperationName, effectiveOperationType, documentOperationTypes, documentOperationType, graphqlQueryOf, confirmationMethod };
