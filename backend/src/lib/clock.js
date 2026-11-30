/**
 * Authoritative server clock. All eligibility checks use this instead of `new Date()`
 * so tests can control time (SRS 6.3: boundary tests use controlled server time).
 */
let provider = () => new Date();

export function now() {
  return provider();
}

/** Test hook: replace the clock. Pass null to restore the real clock. */
export function setClock(fn) {
  provider = fn ?? (() => new Date());
}
