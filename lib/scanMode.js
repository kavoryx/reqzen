// How a scan chooses its rules.
//   automatic (default): every project is scanned with every rule that fits it. The built-in rules for all supported
//                        languages and for GraphQL are applied, GraphQL rules are fitted to what each project uses, and
//                        rules the person wrote or edited are applied in addition, never instead.
//   chosen:              only the rules chosen in Settings, as before.
const { fileMatcher } = require('./githubScan');
const { activeRules } = require('./scanRules');
const { isBuiltInRules } = require('./sourceScanner');

const AUTOMATIC = 'automatic';
const CHOSEN = 'chosen';
const STACKS = ['rest', 'graphql'];

/** A mode from a preference or an input: anything but "chosen" means automatic. */
const normalize = (value) => (value === CHOSEN ? CHOSEN : AUTOMATIC);

/** The stacks a person left out for one project: a list of "rest" and "graphql". */
function cleanExclude(value) {
  return Array.isArray(value) ? [...new Set(value.filter((item) => STACKS.includes(item)))] : [];
}

function combinePatterns(patterns) {
  const list = patterns.filter(Boolean);
  if (list.length === 0) return '';
  return list.length === 1 ? list[0] : list.map((p) => `(?:${p})`).join('|');
}

/**
 * What the REST pass of a scan uses: { rules, matchFile, skipRules, custom, label }.
 *  - rules:     given to the source scanners (they add a custom set on top of the built-in scanners)
 *  - matchFile: which file names are read
 *  - skipRules: an object with skipPathPattern, for the folder walk
 *  - custom:    the person's own rule set when it is not a built-in one, else null
 */
function restSetup(savedRules, mode) {
  const chosen = activeRules(savedRules);
  if (normalize(mode) === CHOSEN) {
    return { mode: CHOSEN, rules: chosen, matchFile: fileMatcher(chosen), skipRules: chosen, custom: null, label: chosen.name };
  }
  const builtIn = activeRules(null);
  const custom = savedRules && !isBuiltInRules(chosen) ? chosen : null;
  const builtInMatch = fileMatcher(builtIn);
  const customMatch = custom ? fileMatcher(custom) : null;
  return {
    mode: AUTOMATIC,
    rules: custom || builtIn,
    matchFile: (name) => builtInMatch(name) || (customMatch !== null && customMatch(name)),
    skipRules: { skipPathPattern: combinePatterns([builtIn.skipPathPattern, custom && custom.skipPathPattern]) },
    custom,
    label: custom ? `Automatic (all built-in rules + ${custom.name})` : 'Automatic (all built-in rules)',
  };
}

module.exports = { AUTOMATIC, CHOSEN, STACKS, normalize, cleanExclude, restSetup };
