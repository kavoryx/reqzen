'use strict';
const human = require('./human');
const json = require('./json');
const junit = require('./junit');

const FORMATS = { human, json, junit };
function render(format, report, redactor) {
  const renderer = FORMATS[format];
  if (!renderer) throw new Error(`Unknown format ${format}. Use human, json or junit.`);
  // The report object is redacted before it is turned into text, then the text is redacted again, so a value that only
  // looks like a secret once it is joined with other text is still caught.
  return redactor.text(renderer.render(redactor.deep(report)));
}
module.exports = { render, FORMATS };
