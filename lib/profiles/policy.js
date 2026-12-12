// Rules that depend on the profile in use. A profile marked sensitive never sends anything to a hosted AI provider;
// only a model on this computer can be used (SEC-N26).
const HOSTED = ['claude', 'openai'];
const isHostedProvider = (provider) => HOSTED.includes(provider);

/** The provider that may actually be used: a sensitive profile is held to the local model whatever was saved. */
function effectiveProvider(provider, profile) {
  if (profile && profile.sensitive === true && isHostedProvider(provider)) return 'local';
  return provider;
}

/** The reason a save is refused, or null when it is allowed. */
function blockedProviderMessage(provider, profile) {
  if (profile && profile.sensitive === true && isHostedProvider(provider)) {
    return `The profile "${profile.name}" is marked sensitive, so it can only use a model on this computer.`;
  }
  return null;
}

/** The reason a profile switch is refused, or null. `work` is the activity snapshot. */
function switchBlockedMessage(work) {
  const kinds = Object.keys(work || {});
  if (!kinds.length) return null;
  const names = { requests: 'a request', streams: 'a stream', scans: 'a scan' };
  const what = kinds.map((k) => names[k] || k).join(' and ');
  return `Wait for ${what} to finish, or stop it, before switching profiles.`;
}
module.exports = { isHostedProvider, effectiveProvider, blockedProviderMessage, switchBlockedMessage };
