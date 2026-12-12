'use strict';
// What the command line may send (step S44, doc 09 "CLI and CI action" rules). On top of the guardian every plan already passes:
//   - a flow that changes data needs --allow-write AND an environment on the --allow-env list
//   - production is blocked unless it is on the --allow-env list
// The flags are the user's consent, written down in the command (or the CI file), so there is no prompt. Nothing here reads a secret.
const matches = (list, environment) => list.some((entry) => {
  const e = entry.trim().toLowerCase();
  return e !== '' && (e === String(environment.name).toLowerCase() || e === String(environment.environmentId).toLowerCase());
});

/** The environment names or ids from `--allow-env a,b` (an empty list when the flag is absent). */
const parseAllowList = (value) => (typeof value === 'string' ? value.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 50) : []);

const isAllowListed = (allowEnv, environment) => matches(allowEnv, environment);

/** { ok, reasons[] } for a guarded plan. `guard` is the result of guardian.guard (it needs perStep). */
function evaluate({ guard, environment, allowWrite = false, allowEnv = [] }) {
  const reasons = [];
  const listed = matches(allowEnv, environment);
  const writes = (guard.perStep || []).filter((s) => s.risk && s.risk.write);
  if (environment.production === true && !listed) reasons.push(`${environment.name} is production. Production is blocked unless you list it with --allow-env ${environment.name}.`);
  if (writes.length > 0 && !allowWrite) reasons.push(`This flow changes data in ${writes.length} step${writes.length === 1 ? '' : 's'} (${writes.map((s) => s.stepId).join(', ')}). Add --allow-write to allow it.`);
  if (writes.length > 0 && !listed) reasons.push(`Flows that change data only run in environments you list with --allow-env. ${environment.name} is not listed.`);
  return { ok: reasons.length === 0, reasons };
}

module.exports = { evaluate, parseAllowList, isAllowListed };
