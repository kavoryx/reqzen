// Pure wording and rules for the Rule packs screen (step S47). No React and no calls to the main process.
export type Provenance = { status: 'verified' | 'signed-untrusted' | 'unsigned' | 'tampered'; fingerprint: string };
export type PackRuleSet = { index: number; name: string; kind: 'http' | 'graphql' };
export type InstalledPack = { id: string; name: string; version: string; author: string; installedAt: string; usable: boolean; problem: string; provenance: Provenance; frameworks: string[]; description?: string; tests: number; ruleSets: PackRuleSet[]; acceptedUnverified: boolean };
export type Inspection = { ok: boolean; problems: string[]; warnings: string[]; manifest?: { id: string; name: string; version: string; author: string; frameworks: string[]; description: string }; hash?: string; provenance?: Provenance; ruleSets?: PackRuleSet[]; tests?: number; installed?: { version: string } | null; needsAccept?: boolean };
export type TestResult = { fixture: string; ruleSet: string; ok: boolean; expected: number; found: number; missing: string[]; extra: string[]; note: string };
export type RegistryPack = { id: string; version: string; name: string; author: string; description: string; url: string; sha256: string };

export const rulePackStrings = {
  title: 'Rule packs',
  intro: 'Packs teach the scanner new frameworks. A pack is data only: it never runs code. Look at what a pack says, and test it, before you use it.',
};

/** The words shown for where a pack came from. Colour is never the only signal. */
export function provenanceLabel(p: Provenance): { label: string; detail: string } {
  switch (p.status) {
    case 'verified': return { label: 'Verified', detail: 'Signed by a key you trust.' };
    case 'signed-untrusted': return { label: 'Signed, key not trusted', detail: 'Nobody has changed it since it was signed, but you have not said you trust this key.' };
    case 'tampered': return { label: 'Changed or damaged', detail: 'It does not match its signature, or the file changed after install. It is not used.' };
    default: return { label: 'Unsigned', detail: 'Nobody vouches for who wrote it.' };
  }
}

/** Whether the Install button may be pressed: the pack passes its checks, and an unverified pack was explicitly accepted. */
export const canInstall = (i: Inspection | null, accepted: boolean): boolean => Boolean(i && i.ok && (!i.needsAccept || accepted));

/** The line shown above a review: new install, upgrade, or the same version again. */
export function installNote(i: Inspection): string {
  if (!i.manifest) return '';
  if (!i.installed) return `New: ${i.manifest.name} ${i.manifest.version}`;
  return i.installed.version === i.manifest.version ? `Already installed at ${i.installed.version}; installing again replaces it.` : `Replaces version ${i.installed.version} with ${i.manifest.version}.`;
}

/** A short summary of a test run. */
export const testSummary = (passed: number, failed: number): string => (failed === 0 ? `All ${passed} test${passed === 1 ? '' : 's'} passed.` : `${failed} of ${passed + failed} test${passed + failed === 1 ? '' : 's'} failed.`);

/** The preset id the scan-rules editor loads for one rule set of a pack. */
export const presetId = (packId: string, index: number): string => `pack:${packId}:${index}`;
