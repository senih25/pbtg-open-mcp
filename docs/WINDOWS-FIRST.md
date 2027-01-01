# Windows-first release policy

Status: Windows x64 is the only actively qualified host platform in this release cycle.

- Run release CI and local acceptance on Windows. Linux and macOS qualification, compatibility work and publication are paused.
- Existing portable implementations and security checks remain intact; do not remove safeguards to obtain a passing test. Existing installed builds are not disabled by this policy.
- A successful Windows CI run is not evidence of Linux/macOS support, independent security review, installer/store certification, or production readiness.
- Keep prior platform coverage in Git history. Resume other platforms only in a separate reviewed change with their full security, runtime and packaging matrix restored and passing.
- Do not weaken branch protection. If required check names change, reconcile required checks explicitly after the replacement Windows checks are verified.

Core/MCP: the release gate and prepublish check require Windows; portable runtime and security branches remain available but unqualified. Retain Windows live Chrome and visual tests, dependency audits and license checks.
