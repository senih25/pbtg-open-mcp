# Ownership and authorship evidence

**Owner:** Senih Bayankulu (GitHub `senih25`, senih@senihbayankulu.com). **Owned works:** the orchestration layer (Apache-2.0) and PBT-G (`guard/`, proprietary). Upstream Chrome DevTools MCP and Desktop Commander MCP are third-party works and are not claimed (see [`LICENSING.md`](LICENSING.md)).

## Evidence carried by the product itself

| Evidence | Where |
|---|---|
| Copyright and SPDX header in every owned source file | `src/index.ts` (Apache-2.0), `guard/*.mjs` (`LicenseRef-PBT-G-Proprietary`), `scripts/`, `bench/` |
| License map with an explicit proprietary exception | `LICENSE` (preamble), `NOTICE`, `guard/LICENSE` |
| Identity in the running server | MCP `initialize` instructions name `PBT-G/<version>` and the owner; `pbt-guard status` prints product, owner, policy and audit state |
| Provenance on every action | each audit entry carries `product: "PBT-G/<version>"`, the client name, the decision and a SHA-256 hash chained to the previous entry |
| Publication control | `guard/package.json` is `private` and its `prepublishOnly` refuses `npm publish`; the root package `files` excludes `guard/` |

## Evidence the owner should add (not automatable from the code)

1. **Commit authorship.** Since 2026-09-27 the development machine's global Git identity is `Senih Bayankulu <senih@senihbayankulu.com>`. Earlier history, as pushed to the owner's GitHub account `senih25`: six commits under the owner's GitHub no-reply address (`senih25@users.noreply.github.com`) and one documentation commit (`e4aa88b`) recorded as `Codex <codex@openai.com>` — written by the Codex agent while the machine's global identity was set to Codex.
2. **Signed history.** Done from `v0.2.1-rc.1`: release commits and tags are signed with an SSH key held by the owner and registered on GitHub (`SHA256:MgpF9DBa/DMVfXCh5pDRdGF+rzxd1mnTTUUKrtOuuXQ`); verification steps in [`PROVENANCE-0.2.1-rc.1.md`](PROVENANCE-0.2.1-rc.1.md). Earlier history is unsigned and is not rewritten.
3. **Independent timestamp.** A commit hash commits to every file in the tree. Timestamp the release commit hash with a third party (for example OpenTimestamps, a notary deposit of the release archive, or registration of the software as a work with the copyright authority).
4. **Trademark.** File "PBT-G" / the product name with TÜRKPATENT and, for global use, via the Madrid Protocol.
5. **AI assistance disclosure.** Parts of this code were written with AI coding assistants under the owner's direction (commits carry `Co-Authored-By` trailers where applicable). Copyright offices, for example the U.S. Copyright Office, protect human authorship: keep records of the owner's design decisions, specifications, reviews and modifications, and disclose AI-generated material when registering. Obtain legal advice for registrations and disputes.
