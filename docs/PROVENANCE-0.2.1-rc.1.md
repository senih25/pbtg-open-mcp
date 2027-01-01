# Provenance record — 0.2.1-rc.1

Factual record of where this release candidate comes from, what it contains and how it can be verified. Ownership
and licensing are stated in [`NOTICE`](../NOTICE), [`LICENSING.md`](LICENSING.md) and [`OWNERSHIP.md`](OWNERSHIP.md);
this file does not add legal conclusions.

## Identity

| Item | Value |
|---|---|
| Product | Personal Browser & Terminal MCP (npm name `personal-browser-terminal-mcp`) |
| Version | `0.2.1-rc.1` — release candidate: signed Git tag only; no GitHub Release, not published to npm |
| Source repository | `github.com/senih25/personal-browser-terminal-mcp` (private) |
| Baseline | `29dc14d` (`fix: strip unsupported upstream UI metadata`), CI run `36359989539` green |
| Release commit / tag | `chore: prepare v0.2.1-rc.1`, tag `v0.2.1-rc.1` — both signed (see below). Their hashes, the CI run of the release commit and the artifact hashes are in the release evidence record: a file cannot contain the hash of the commit or package that contains it. |

## Components

| Component | Origin | License | In the npm package |
|---|---|---|---|
| Orchestration layer (`src/`, `scripts/`, `bench/`, `test/`, `docs/`) | original work of the owner | Apache-2.0 | built `dist/`, `docs/` |
| PBT-G (`guard/`) | original work of the owner | proprietary (`guard/LICENSE`) | no — enforced by `scripts/release-check.mjs` |
| Chrome DevTools MCP `chrome-devtools-mcp` 1.10.1 | Google LLC and contributors | Apache-2.0 | runtime dependency |
| Desktop Commander MCP `@wonderwhy-er/desktop-commander` 0.2.51 | Eduard Ruzga and contributors | MIT | runtime dependency |
| MCP TypeScript SDK `@modelcontextprotocol/sdk` 1.30.1 | Model Context Protocol project | MIT | runtime dependency |

Direct dependencies are exact-pinned; the full production dependency tree and its licenses are in
[`DEPENDENCY-LICENSES.md`](DEPENDENCY-LICENSES.md) and in the CycloneDX SBOM of the release evidence.

## Development record

- History before this release: 22 commits. Authors: Senih Bayankulu (`senih@senihbayankulu.com`, 12), the owner's
  GitHub no-reply address `senih25@users.noreply.github.com` (6), Dependabot (3), and one documentation commit
  (`e4aa88b`) recorded as `Codex <codex@openai.com>` (see [`OWNERSHIP.md`](OWNERSHIP.md)).
- AI-assisted development: the code was written with AI coding assistants (Anthropic Claude, OpenAI Codex) working
  in the owner's repository under the owner's direction; 12 commits carry a `Co-Authored-By` trailer naming the
  assistant. Requirements, design decisions, acceptance gates and reviews are recorded in commit messages, the
  changelog and `docs/`.

## Signing

From `v0.2.1-rc.1`, release commits and tags are signed with an SSH key held by the owner and registered on the
GitHub account `senih25` as a signing key. Earlier history is unsigned and has not been rewritten.

| Item | Value |
|---|---|
| Mechanism | Git SSH signatures (`gpg.format=ssh`), namespace `git` |
| Key | ED25519, `SHA256:MgpF9DBa/DMVfXCh5pDRdGF+rzxd1mnTTUUKrtOuuXQ` |
| Principal | `senih@senihbayankulu.com` |

Public key, as an `allowed_signers` line:

```
senih@senihbayankulu.com namespaces="git" ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIM7O8mqH3pQOPOo+Nhf33Mjj6lNHkmkceUKoW6YSkGUG
```

Verification: put that line in a file, then

```
git -c gpg.ssh.allowedSignersFile=<file> verify-commit <commit>
git -c gpg.ssh.allowedSignersFile=<file> verify-tag v0.2.1-rc.1
```

Accept only `Good "git" signature for senih@senihbayankulu.com with ED25519 key SHA256:MgpF9DBa/DMVfXCh5pDRdGF+rzxd1mnTTUUKrtOuuXQ`.
Git reports the principal that `allowed_signers` maps to the key and does not compare it with the committer, so check
the principal and the fingerprint, not only the exit code. GitHub shows the commit and tag as Verified.

## Build and CI provenance

- Build: `npm ci` from the committed lockfile (lockfile v3), then `tsc`; `dist/` is not committed.
- CI: `.github/workflows/ci.yml` on GitHub-hosted runners — release gate (typecheck, tests, license gate,
  `npm audit`, package contents) on Ubuntu Node 20/22 and Windows Node 22, then the live 56-tool check and the PBT-G
  end-to-end test on Windows with real Chrome; macOS on manual dispatch only.
- Release evidence (outside the package): SHA-256 of the `npm pack` tarball, the `git archive` source archive, the
  built `dist/` files and the SBOM; `npm audit` result; tool count, PBT-G and unserved-UI gates.
- Artifact attestation (SLSA provenance via GitHub): not configured — for private repositories it requires GitHub
  Enterprise Cloud.
