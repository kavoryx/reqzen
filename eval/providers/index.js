const stub = require('./stub');
const local = require('./local');
const discovery = require('./discovery');

/** createProvider('stub') or createProvider('local', { model, baseUrl, chat }). */
function createProvider(name = 'stub', options = {}) {
  if (name === 'stub') return stub;
  if (name === 'discovery') return discovery;
  if (name === 'local') return local.create(options);
  throw new Error(`Unknown provider "${name}". Use stub, discovery or local.`);
}

module.exports = { createProvider };
