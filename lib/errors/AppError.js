const catalog = require('./catalog');

/** An error with a catalogue code. `message` defaults to the catalogue title; pass one to keep wording. */
class AppError extends Error {
  /** @param {string} code a key of lib/errors/catalog.js */
  constructor(code, { cause, context, message } = {}) {
    if (!Object.prototype.hasOwnProperty.call(catalog, code)) throw new Error(`Unknown error code ${code}.`);
    super(message || catalog[code].title, cause ? { cause } : undefined);
    this.name = 'AppError';
    this.code = code;
    this.context = context && typeof context === 'object' ? context : undefined;
  }

  /** Title, cause and next step for display. */
  get details() { return catalog[this.code]; }
}

module.exports = { AppError, catalog };
