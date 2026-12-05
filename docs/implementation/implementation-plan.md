# Implementation Plan

1. **Security baseline**
   - Bind request URLs to immutable environment ID plus exact origin.
   - Restrict token endpoints to locally approved token types.
   - Add DNS classification and connection pinning.
2. **Environment ordering**
   - Add strict order helpers and atomic storage.
   - Expose narrow IPC methods.
   - Add drag, insertion feedback, and keyboard movement.
3. **HTTP UX**
   - Permit configured HTTP/private origins.
   - Warn and require explicit acknowledgement for sensitive HTTP requests.
4. **Snapshot merge**
   - Add identity normalization, deterministic comparison, and collision checks.
   - Add selection/strategy IPC flow.
   - Validate and atomically replace the destination workspace record.
5. **Recent APIs**
   - Derive sanitized latest entries from existing history.
   - Add Library tab, sidebar section, and unavailable-item handling.
   - Keep existing history behavior unchanged.
6. **Polish and verification**
   - Add focused unit/integration tests.
   - Run typecheck, build, full tests, and npm audit.

Implementation is incremental. A failed phase must not require rollback of unrelated phases.
