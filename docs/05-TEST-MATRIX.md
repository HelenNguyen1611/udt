# Universal Delivery Toolkit — Test Matrix

**Reviewer stance:** Principal Test Engineer / SRE.
**Inputs:** 01-ARCHITECTURE-v1, 02-DESIGN-REVIEW-and-v2, 03-DOMAIN-MODEL, 04-IMPLEMENTATION-ROADMAP.
**Doctrine:**

1. Every Domain Model invariant (§7) and anti-invariant (§8) maps to at least one P0 test. An invariant without a test is a comment, not an invariant.
2. Integration/e2e/chaos tests run against **real sshd containers** — mocked SSH proves nothing about the failure modes this tool exists to prevent.
3. Chaos tests are not optional extras: this tool's entire value proposition is behavior under failure. The kill-matrix (T-CRASH-01) is a release gate for 1.0.
4. Priorities: **P0** = release-blocking for the milestone that owns it; **P1** = must exist before 1.0; **P2** = accepted debt, tracked.

## Fixture Inventory (referenced below)

| Fixture | Contents |
|---|---|
| `FX-SSHD` | plain Ubuntu sshd container (baseline target) |
| `FX-SSHD-NOSYM` | sshd container, symlinks disabled on the deploy path |
| `FX-SSHD-KEYSWAP` | sshd whose host key can be swapped at runtime (MITM sim) |
| `FX-LARAVEL` | nginx + PHP-FPM (realistic OPcache config) + MySQL + Laravel fixture app with `/__version` endpooint and a reversible + an irreversible migration |
| `FX-NODE` | Node/Express fixture app under a supervisor with restart command, `/health` endpoint, and a "crash on boot" build variant |
| `FX-WP` | WordPress fixture with seeded uploads/ and a runtime-writes-to-codebase plugin (drift generator) |
| `FX-STATIC` | static site fixture repo (deterministic content, one-line change script) |
| `FX-GIT-DIRTY` | script that makes the fixture repo dirty/clean on demand |
| `FX-CANARY` | canary secret values planted in env, keychain mock, and exec-provider; plus a remote script that echoes its environment (leak amplifier) |
| `FX-BREAKER` | build variants: HTTP-500 build, slow-response build, crash-on-boot build |
| `FX-CHAOS` | harness that kills the CLI process (SIGKILL) at named phase boundaries and mid-step |
| `FX-CLOCK` | container with skewed system clock (±10 min) |

---

## A. Artifact Reproducibility (owns: M3; invariant 2)

### T-ART-01 — Cross-OS ArtifactId equality · **integration · P0**
- **What:** identical source tree ⇒ identical ArtifactId on Linux, macOS, Windows.
- **Preconditions:** FX-STATIC checked out at same commit on all 3 CI OSes.
- **Steps:** run `udt build` on each OS; collect ArtifactIds.
- **Expected:** three identical ids; manifests byte-identical.
- **Fixtures:** FX-STATIC, 3-OS CI.
- **Risk if untested:** promotion (build once, ship everywhere) silently broken — the core v2 idea dies; staging and prod run different bytes.

### T-ART-02 — Dirty flag is sticky and unlaunderable · **unit · P0**
- **What:** artifact sealed from a dirty tree stays `dirty=true` through store, list, promote paths; no API mutates a sealed manifest.
- **Preconditions:** FX-GIT-DIRTY applied.
- **Steps:** build dirty → seal → attempt every read/copy/promote path → inspect manifest.
- **Expected:** `dirty=true` everywhere; mutation attempts are domain violations (hard failure).
- **Risk:** untracked local hacks reach production while the journal claims a clean commit — audit trail becomes a lie.

### T-ART-03 — Store tamper detection · **security · P1**
- **What:** modifying a stored artifact's bytes is detected at read time (checksum mismatch).
- **Steps:** build → flip one byte in stored tar → `udt deploy --artifact <id>`.
- **Expected:** refusal before any transfer; explicit integrity error code.
- **Fixtures:** FX-STATIC.
- **Risk:** corrupted or maliciously altered artifact ships under a trusted id.

### T-ART-04 — Manifest determinism internals · **unit · P0**
- **What:** file ordering, mtime normalization, permission normalization, path separator handling each independently deterministic.
- **Steps:** property tests permuting file creation order, mtimes, platform-style paths.
- **Expected:** manifest hash invariant under all permutations.
- **Risk:** flaky ArtifactIds → spurious "new artifact" noise → teams stop trusting promotion.

### T-ART-05 — GC never orphans a retained Release · **integration · P1**
- **What:** artifact expiry may not delete artifacts still referenced by retained/rollback-anchor Releases.
- **Steps:** deploy ×3, set aggressive artifact retention, run GC, then `udt rollback`.
- **Expected:** rollback succeeds; GC skipped referenced artifacts and journaled why.
- **Risk:** rollback path exists on paper, artifact gone in reality.

## B. Protected Production Deployment (owns: M8; invariants 3, 5; anti-invariants "dirty prod")

### T-PROT-01 — Dirty artifact rejected before lock · **integration · P0**
- **Steps:** FX-GIT-DIRTY → build → `udt deploy production --confirm=production`.
- **Expected:** state `Rejected`, exit code 1-family, **no LockAcquired event**, no remote connection made.
- **Risk:** unreproducible code in prod; also rejection-after-lock would deny service to valid deploys.

### T-PROT-02 — Missing confirmation ⇒ plan only, zero effects · **integration · P0**
- **Preconditions:** protected env, clean artifact.
- **Steps:** `udt deploy production` (no confirm); network/FS effect recorder wrapped around the run.
- **Expected:** plan printed, exit 0, recorder shows zero remote writes/commands; journal has `DeploymentPlanned` only.
- **Fixtures:** FX-SSHD + effect recorder.
- **Risk:** "dry-run default" is the headline safety feature; if it leaks effects once, user trust is unrecoverable.

### T-PROT-03 — Promotion ships the identical artifact · **e2e · P0**
- **Steps:** deploy to staging; capture ArtifactId; `udt deploy production --artifact <id> --confirm=production`; compare live checksums staging vs prod.
- **Expected:** same ArtifactId in both journals; served content hash identical.
- **Fixtures:** two FX-SSHD instances.
- **Risk:** promotion silently rebuilds — reintroduces laptop-artifact drift (design review W1).

### T-PROT-04 — Non-atomic strategy refused on protected env · **unit · P1**
- **Steps:** config protected env + `in-place-sync` without explicit allow → plan.
- **Expected:** validation failure naming the strategy's non-atomicity; explicit override key required.
- **Risk:** shared-hosting fallback quietly downgrades production atomicity guarantees.

### T-PROT-05 — CI confirmation semantics · **integration · P1**
- **What:** non-TTY runs never prompt; `--confirm` flag is the only path; missing flag = plan mode, not a hang.
- **Expected:** headless run terminates promptly with documented exit code.
- **Risk:** pipelines hang forever at an invisible prompt — the classic CI footgun.

## C. SSH Trust (owns: M2; invariant 12)

### T-SSH-01 — Unpinned host receives nothing · **integration · P0**
- **Steps:** fresh env, no `udt target trust`, run doctor/deploy.
- **Expected:** refusal with fingerprint + remediation hint; packet capture shows no auth attempt beyond key exchange, zero bytes of payload.
- **Fixtures:** FX-SSHD.
- **Risk:** first-deploy MITM steals prod credentials.

### T-SSH-02 — Host key change = hard stop · **security/chaos · P0**
- **Steps:** trust host → swap container host key (FX-SSHD-KEYSWAP) → deploy.
- **Expected:** unconditional refusal (no interactive "continue anyway?"), distinct error code, `TargetTrustRefused` journaled.
- **Risk:** the exact attack host pinning exists for; an "override prompt" here would train users to click through.

### T-SSH-03 — Remote command injection suite · **security · P0**
- **What:** config-sourced values (paths, hostnames, shared paths, hook args) containing `;`, `$()`, backticks, quotes, newlines, unicode homoglyphs cannot alter remote command structure.
- **Steps:** adversarial config corpus → build remote commands → execute against FX-SSHD with a command-logging shell.
- **Expected:** every payload arrives as an inert argv element; remote log shows exactly one command per step.
- **Risk:** any repo committer gets RCE on production via a config PR — repos have many committers, this is a real threat model.

### T-SSH-04 — `unsafeShell` opt-in is step-scoped · **unit · P2**
- **Expected:** flag on one step never relaxes escaping for any other step; plan output marks the step visibly.
- **Risk:** one escape hatch becomes a global hole.

## D. Secret Redaction (owns: M8; invariant 8)

### T-SEC-01 — Canary leak sweep, full pipeline · **security/e2e · P0**
- **Steps:** plant FX-CANARY values in all providers → full deploy (verbose + `--json` + failure paths forced) → grep every byte written to stdout, stderr, log files, journal, event stream, staged remote files.
- **Expected:** zero occurrences of any canary value; SecretRefs appear instead.
- **Risk:** credentials in CI logs — the most common real-world deploy-tool breach, and logs are forever.

### T-SEC-02 — Redaction of captured remote/child output · **security · P0**
- **Steps:** remote hook script deliberately echoes its environment (FX-CANARY amplifier); capture all streams.
- **Expected:** known secret values scrubbed from captured output; scrub event counted in report (so silence ≠ false confidence).
- **Risk:** the server itself leaks what the CLI carefully hid; this is the documented residual-risk path — it must be measured, not assumed.

### T-SEC-03 — Journal/domain events carry refs only · **unit · P0**
- **Steps:** serialize every domain event type populated with resolved secrets in scope.
- **Expected:** serialized forms contain SecretRef names only, by construction (type-level test).
- **Risk:** append-only journal makes a leaked secret un-deletable.

### T-SEC-04 — Literal secret in config fails validation · **unit · P1**
- **Steps:** config corpus with plausible key/token literals (PEM headers, `AKIA…`, high-entropy strings in auth fields).
- **Expected:** validation error pointing at the offending line, suggesting `${secret:NAME}`.
- **Risk:** secrets committed to repos — the tool should refuse to normalize the anti-pattern.

### T-SEC-05 — Provider chain semantics · **unit · P1**
- **What:** resolution order, missing-secret error clarity, exec-provider timeout/failure behavior (fails the deploy pre-lock, never mid-activation).
- **Risk:** secret resolution failing *after* activation would strand a live deploy for a config problem knowable upfront.

## E. Lock & Fencing (owns: M6; invariants 4; anti-invariant "two Activating")

### T-LOCK-01 — Concurrent deploy refused · **integration · P0**
- **Steps:** two real CLI processes, same env, staggered by 1s (FX-SSHD).
- **Expected:** loser exits with holder identity + acquisition time; no partial state from loser on remote; journal records the refused attempt.
- **Risk:** interleaved releases corrupt the `current` pointer — the classic two-deployers incident.

### T-LOCK-02 — Steal fences the stale holder · **integration · P0**
- **Steps:** deployment A holds lock (artificial stall pre-activation) → `udt unlock --steal` → deployment B activates → A resumes and attempts activation with token n.
- **Expected:** A's activation refused ("stale fencing token"), A terminates as failed *without* live effects; B unaffected; `LockStolen` journaled with old/new owners.
- **Risk:** the *reason* fencing exists — steal-then-zombie-writes is otherwise undetectable and catastrophic.

### T-LOCK-03 — TTL uses remote clock · **integration · P1**
- **Steps:** FX-CLOCK skews client clock ±10min; verify lease expiry decisions.
- **Expected:** expiry judged on host time; skewed client can neither immortalize nor prematurely kill a lease.
- **Risk:** clock skew silently disables mutual exclusion.

### T-LOCK-04 — RollbackFailed holds the lock · **integration · P0**
- **Steps:** force rollback failure (delete prior release dir mid-rollback) → attempt new deploy from second terminal.
- **Expected:** new deploy refused; only `--steal` (deliberate human act) unblocks; journal states why the env is frozen.
- **Risk:** automated retries pile onto a broken environment — the "make it worse at machine speed" SRE nightmare.

### T-LOCK-05 — Token monotonicity property · **unit · P1**
- **Expected:** across arbitrary acquire/release/expire/steal sequences (property test), tokens strictly increase and are never reissued.
- **Risk:** token reuse re-admits a fenced-out zombie.

## F. Failed Verification → Auto-Rollback (owns: M7; anti-invariant "succeeds without verdict")

### T-VER-01 — Broken build heals itself · **e2e · P0**
- **Steps:** deploy FX-BREAKER 500-build with `autoOnFailedVerify: true`.
- **Expected:** site serves previous release within the verify budget; exit code 5; journal sequence exactly `ReleaseActivated → VerificationFailed → RollbackInitiated(auto) → ReleaseActivated(prev) → VerificationPassed → RollbackCompleted`.
- **Fixtures:** FX-SSHD, FX-BREAKER.
- **Risk:** the headline safety feature; if the sequence or exit code drifts, CI systems make wrong decisions on top of it.

### T-VER-02 — Inconclusive ≠ Passed · **integration · P0**
- **Steps:** block verify's network path (checks can't run) on (a) open env, (b) protected env.
- **Expected:** (a) warn + configured policy; (b) deployment fails, does **not** report success; journal `VerificationInconclusive`.
- **Risk:** "checks didn't run" counted as green — silent unverified prod deploys.

### T-VER-03 — Verify is read-only · **integration · P1**
- **Steps:** checksum remote tree before/after verify phase (including failure paths).
- **Expected:** byte-identical.
- **Risk:** judgment mutating the subject invalidates every other guarantee.

### T-VER-04 — Retry budget prevents rollback storms · **integration · P1**
- **Steps:** FX-BREAKER slow-build responding 200 after warmup; checks with retry budget.
- **Expected:** warmup flake absorbed by retries; total verify time bounded and printed in plan; no rollback.
- **Risk:** flaky checks → rollback flapping → teams disable auto-rollback → feature dead in practice.

### T-VER-05 — Rollback's own verification fails · **chaos · P0**
- **Steps:** deploy broken build AND corrupt the previous release dir first.
- **Expected:** state `RollbackFailed`, lock held (see T-LOCK-04), loud human-required message, exit code distinct from 5; nothing retries automatically.
- **Risk:** the tool's worst case must fail loudly and stop — not loop, not lie.

## G. Crash Recovery (owns: M12 gate; invariants 6, 10)

### T-CRASH-01 — Kill matrix at every phase boundary · **chaos · P0 (1.0 release gate)**
- **What:** SIGKILL the CLI at each boundary (post-plan, post-lock, mid-transfer, post-stage, post-prepare, mid-activate, post-activate/pre-verify, mid-verify, pre-finalize) × project types (static, node, laravel).
- **Steps:** FX-CHAOS scripted matrix; after each kill, run `udt deploy` (or `doctor`) again.
- **Expected:** next invocation drives the interrupted Deployment to a *correct* terminal state per journal (AbortedClean pre-activation; detected interrupted-post-activation otherwise); live site is never in an unserved/mixed state; lock recoverable via TTL.
- **Fixtures:** FX-CHAOS + all app fixtures.
- **Risk:** the difference between a deploy tool and a production deploy tool is exactly this matrix.

### T-CRASH-02 — Kill mid-transfer leaves live site byte-identical · **chaos · P0**
- **Steps:** hash served content → kill during transfer → hash again → redeploy.
- **Expected:** identical hashes; orphan staged dir removed by next run and journaled.
- **Risk:** invariant 6 is the promise on which "deploy on a Friday" rests.

### T-CRASH-03 — Kill between activate and verify · **chaos · P0**
- **Steps:** kill immediately after symlink swap; run next `udt` command.
- **Expected:** preflight detects "activated but unverified" from remote journal; requires explicit operator choice (verify-now / rollback), refuses to blindly deploy over it.
- **Risk:** the ambiguous-state window; guessing here means either killing a good release or blessing a bad one.

### T-CRASH-04 — Resume skips completed resumable steps · **integration · P1**
- **Steps:** kill mid-transfer → `udt deploy --resume`.
- **Expected:** completed resumable steps skipped (verified via journal + transfer byte counts), non-resumable steps re-run; result identical to a clean deploy (content hash).
- **Risk:** resume that re-runs non-idempotent steps is worse than no resume.

### T-CRASH-05 — In-place-sync crash keeps maintenance page up · **chaos · P1**
- **Steps:** FX-SSHD-NOSYM + FX-WP; kill mid-sync.
- **Expected:** maintenance page still served (never a half-synced site); restore path from retained release copy works; maintenance cleared only after successful restore.
- **Risk:** the guarded fallback strategy's whole justification is behavior in exactly this scenario.

## H. Rollback Across Migration Boundary (owns: M10; invariant 11)

### T-MIG-01 — Migration gate on protected envs · **integration · P0**
- **Steps:** FX-LARAVEL deploy containing a migration step, without `--allow-migrations`, on protected env.
- **Expected:** `Rejected` before lock; plan marks the step `irreversible`; with the flag, proceeds and journals the boundary.
- **Risk:** schema changes shipping as a side effect nobody consciously approved.

### T-MIG-02 — Rollback across boundary demands a human · **e2e · P0**
- **Steps:** deploy with irreversible migration → `udt rollback` (no confirmation) → then with explicit confirmation.
- **Expected:** first attempt halts with an explanation of *which* migration and *why* code-only rollback may break; confirmed attempt proceeds and journals `MigrationBoundaryCrossed(backwards, confirmationRef)`; auto-rollback (T-VER-01 path) also halts at the boundary → `FailedLive` + held lock.
- **Fixtures:** FX-LARAVEL.
- **Risk:** old code against new schema = data corruption presented as a successful rollback — the most dangerous false-success in the whole domain.

### T-MIG-03 — Boundary bookkeeping survives replay · **unit · P1**
- **Expected:** ledger replay (see T-JRN-01) reconstructs boundary positions exactly; retention pruning never deletes boundary markers' referents while relevant.
- **Risk:** boundary gate silently evaporates after journal compaction.

### T-MIG-04 — OPcache: new code provably live after swap · **e2e · P0**
- **Steps:** FX-LARAVEL with realistic FPM/OPcache; deploy version N+1; immediately curl `/__version` repeatedly.
- **Expected:** N+1 served (post-swap FPM reload step did its job); test also asserts the reload step is mandatory in every laravel plan.
- **Risk:** design review W3's trap — "successful" deploys serving old code; users debug phantom bugs for days.

## I. Journal Replay (owns: M5; invariant 9)

### T-JRN-01 — Ledger reconstructible from journal alone · **unit (property) · P0**
- **Steps:** generate random valid event sequences (deploys, rollbacks, aborts, prunes, steals) → project ledger → serialize → replay from scratch → compare.
- **Expected:** replayed state identical, including Active pointer, boundaries, retention state.
- **Risk:** journal-as-source-of-truth is the crash-recovery foundation (T-CRASH-*); if replay diverges, recovery lies.

### T-JRN-02 — Append-only + compaction preserves outcomes · **unit · P1**
- **Steps:** attempt in-place mutation via all write paths; run compaction over a long history.
- **Expected:** no API mutates or reorders entries; compacted journal still replays to identical ledger state; every terminal outcome (incl. Rejected/Aborted) survives compaction.
- **Risk:** history rewriting — audit and recovery both die.

### T-JRN-03 — Concurrent append safety · **integration · P1**
- **Steps:** deploy + `udt releases` + notification hook reading journal simultaneously; NDJSON torn-write check under kill (ties into FX-CHAOS).
- **Expected:** no interleaved/torn entries; partial trailing line detected and quarantined on read, not silently dropped.
- **Risk:** corrupt journal = unrecoverable environment state.

### T-JRN-04 — Entry schema versioning · **unit · P1**
- **Expected:** v1 entries readable by later readers (fixture corpus of frozen historical entries); unknown future version fails loudly, not with garbage parsing.
- **Risk:** the M5 "journal schema is forever" risk unmanaged.

## J. Multi-Host Future Risk (design guard; Domain Model §12.1)

### T-MH-01 — Ledger supports per-host activation state · **unit · P2**
- **What:** ledger data model (not behavior) already distinguishes "Release active on host X" from "Environment fully active"; single-host mode is the degenerate case.
- **Expected:** adding a second host to a fixture ledger requires no schema migration.
- **Risk:** single-host assumption hardens into the storage format; multi-host later = breaking migration of every journal in the wild.

### T-MH-02 — Mixed-active is representable and alarming · **unit · P2**
- **Expected:** ledger can represent hosts serving different ReleaseIds; projection flags it as a first-class alarming condition (per §12.1), never as silently "active."
- **Risk:** load-balanced environments half-updated with no way to even *express* the problem.

## K. Pipeline & General Invariants (owns: M1, M4, M5)

### T-PIPE-01 — Plan mode has zero side effects · **integration · P0**
- **Steps:** effect recorder around `udt plan` for every project type and env kind, including protected.
- **Expected:** zero remote connections beyond none-at-all (plan must not even connect), zero local writes outside `.udt/` cache.
- **Risk:** "plan" that touches things cannot be trusted for prod review — invariant DeploymentMode.

### T-PIPE-02 — Execution equals Plan · **integration · P0**
- **Steps:** capture plan → execute → diff journaled steps against plan (order, names, count).
- **Expected:** 1:1 match; injected "plugin adds a step at runtime" test case is refused at execution start.
- **Risk:** approved-plan safety theater — humans approve one thing, machine does another.

### T-PIPE-03 — Effect-scope declarations enforced · **unit · P0**
- **Steps:** declare a pre-activation step with `remote-live` scope → plan validation; runtime attempt of undeclared live effect via transport guard.
- **Expected:** plan-time rejection; runtime guard failure with distinct error code.
- **Risk:** invariant 6 ("pre-activation failures have zero live impact") depends entirely on this enforcement.

### T-PIPE-04 — Exit code contract conformance · **integration · P1**
- **Steps:** scenario table (success / user error / config error / pipeline fail / verify fail / rolled back / rollback failed) run headless; assert codes and `--json` envelope schema.
- **Expected:** exact documented codes; envelope validates against versioned schema.
- **Risk:** CI systems branch on these codes; drift breaks every consumer pipeline invisibly.

### T-PIPE-05 — Exactly-one-Active under stress · **chaos · P1**
- **Steps:** randomized sequence of 50 deploy/rollback/kill operations against one env; after each step, assert exactly one Active in ledger and exactly one served version via HTTP.
- **Expected:** invariant 1 holds at every observation point.
- **Risk:** the invariant everything else assumes; stress is the only honest way to test it.

### T-REL-01 — Rollback anchor never pruned · **unit + integration · P0**
- **Steps:** deploy with `keepReleases: 2` repeatedly; attempt configs with N<2.
- **Expected:** N<2 rejected at validation; pruning always retains the anchor; `udt rollback` succeeds after any number of deploys.
- **Risk:** retention silently amputating the undo button.

### T-REL-02 — Shared paths survive repeated deploys · **e2e · P1**
- **Steps:** FX-WP: seed uploads → 10 deploys → checksum uploads; FX-LARAVEL: nested `storage/` paths.
- **Expected:** byte-identical shared content; links re-established every release.
- **Risk:** losing customer uploads is the incident that ends adoption of a WP deploy tool.

### T-CFG-01 — Config validation matrix + overlay determinism · **unit · P1**
- **Steps:** fixture corpus (valid + systematically broken configs per project type); overlay merge permutations.
- **Expected:** pointed errors with file/line; merge deterministic and documented; ConfigRevision stable across OSes.
- **Risk:** config is the product's UI; bad errors here define the tool's reputation.

### T-CFG-02 — Drift detection (WP mutable code) · **integration · P1**
- **Steps:** FX-WP drift-generator plugin writes into live codebase → next deploy preflight.
- **Expected:** drift reported (files + policy applied), never silently overwritten without the configured policy saying so.
- **Risk:** runtime-written plugin files destroyed on deploy — data loss blamed on the tool.

---

## Traceability: Domain Invariants → Tests

| Invariant (03 §7) | Covered by |
|---|---|
| 1. Exactly one Active | T-PIPE-05, T-VER-01, T-CRASH-01 |
| 2. Sealed Artifact immutable | T-ART-02/03/04 |
| 3. Protected = clean + confirmed | T-PROT-01/02/03/05 |
| 4. No live effect without valid token | T-LOCK-02/05 |
| 5. Execution = Plan | T-PIPE-02 |
| 6. Pre-activation = zero live impact | T-PIPE-03, T-CRASH-02 |
| 7. Anchor never pruned | T-REL-01, T-ART-05 |
| 8. No secret values persisted/emitted | T-SEC-01/02/03 |
| 9. Journal replayable | T-JRN-01/02/03/04 |
| 10. Every Deployment terminates | T-CRASH-01/03 |
| 11. Boundary crossing needs human | T-MIG-01/02/03 |
| 12. Untrusted target gets nothing | T-SSH-01/02 |

## Priority Rollup & Gating

- **P0 (24 tests):** each gates the milestone that owns it (see section headers); T-CRASH-01 additionally gates 1.0.
- **P1 (16):** all green before 1.0.
- **P2 (3):** T-SSH-04, T-MH-01, T-MH-02 — tracked debt; the two T-MH tests should land with M5's ledger schema even though multi-host behavior ships later (they're cheap and prevent an expensive migration).

## Known Coverage Gaps (declared, not hidden)

1. **In-process plugin supply chain** — untestable until the public plugin API exists (2.0); mitigation is architectural (in-repo only) per design review X1.
2. **Redaction of transformed secrets** (base64/rot of a secret echoed remotely) — T-SEC-02 catches verbatim values only; document as residual risk.
3. **Real shared-hosting providers** — FX-SSHD-NOSYM approximates; schedule manual verification against 2–3 real providers before advertising shared-hosting support.
4. **Windows *server* targets** — out of scope for 1.0 (client-side Windows is covered); say so in docs before someone assumes otherwise.
