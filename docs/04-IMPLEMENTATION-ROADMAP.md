# Universal Delivery Toolkit — Implementation Roadmap

**Inputs:** Architecture v2 (02) + Domain Model (03).
**Strategy:** tracer bullet first — a real static site deployed to a real SSH host by M4 —
then harden safety (rollback, lock, verify, secrets), then widen (frameworks), then polish (CI mode, resume).
Every milestone ends with a shippable CLI you can run against the Dockerized SSH test host.

**Standing infrastructure (built in M1, used by all):**
- `e2e/` Docker Compose: an `sshd` container per scenario (Ubuntu, PHP-FPM later, symlink-less later). All integration tests below run against these — no mocked SSH in integration tests, ever.
- CI on macOS + Linux + Windows from M1 (cross-platform is a requirement, so it's tested from day one, not "ported later").
- Journal/event assertions as a shared test helper: most acceptance criteria are phrased as "the Journal contains…" because the Journal is the source of truth (Domain Model §7.9).

Sizing: S ≈ days, M ≈ 1–2 weeks, L ≈ 2–3 weeks (single senior engineer).

---

## M1 — Walking Skeleton: CLI + Config + Plan Mode (M)

- **Goal:** A CLI that parses, validates, and *plans* — proving the config format, error-code contract, and plan-mode invariant ("plan touches nothing") before any remote code exists.
- **Deliverables:** `udt init` (writes config only), `udt validate`, `udt plan <env>` (prints resolved config + placeholder step list), `--json` output flag, documented exit codes 0/1/2.
- **Modules:** `cli/`, `config/` (loader, JSON Schema, overlays, ConfigRevision hash), `report/` (tty + json renderers), typed error hierarchy with codes.
- **Dependencies:** none.
- **Acceptance criteria:** invalid config fails with file/line pointer and exit 2; overlay merge is deterministic; `$schema` autocomplete works in VS Code; same config ⇒ same ConfigRevision hash; plan mode performs zero network/filesystem writes (asserted, not assumed).
- **Risks:** config schema churn later — mitigate by versioning the schema (`v1`) now and treating changes as migrations.
- **Unit tests:** schema validation matrix (valid/invalid fixtures per project type), overlay merge precedence, error-code mapping, ConfigRevision stability.
- **Integration tests:** CLI invoked as a subprocess on all 3 OSes; exit codes and `--json` shape asserted.
- **Demo:** `udt init` in an empty folder → edit YAML → `udt validate` catches a typo with a pointed error → `udt plan staging` prints a plan.

## M2 — Transport + Trust + Doctor (M)

- **Goal:** Talk to a real host safely: SSH session, host-key pinning (TOFU via explicit command), argv-array remote execution, preflight diagnosis.
- **Deliverables:** `udt target trust <env>`, `udt doctor <env>` (local checks + remote reachability, disk, symlink capability probe).
- **Modules:** `transport/` (ssh2 session, command builder with central escaping, `unsafeShell` opt-in), Target trust store, `doctor/`.
- **Dependencies:** M1.
- **Acceptance criteria:** connection to an unpinned host is refused with remediation hint (Invariant 12); command builder rejects string interpolation paths (injection test suite passes); doctor detects: missing disk headroom (keepReleases × artifact-size math), no-symlink hosts, wrong permissions.
- **Risks:** ssh2 edge cases on Windows (agent, key formats) — this is why transport lands this early; Windows CI runs the full suite.
- **Unit tests:** command escaping (quotes, spaces, `;`, `$()`, unicode), trust-store state transitions, doctor rule evaluation.
- **Integration tests:** trust → connect → exec round-trip against Docker sshd; MITM simulation (changed host key ⇒ hard refusal).
- **Demo:** `udt target trust staging` shows fingerprint → `udt doctor staging` prints a green table; swap the container's host key → doctor screams.

## M3 — Artifact: Build, Seal, Store (M)

- **Goal:** The artifact-first core: build a **static** project into an immutable, content-addressed artifact with a manifest.
- **Deliverables:** `udt build` (static project type), `udt artifacts list|inspect`, local ArtifactStore with retention.
- **Modules:** `artifact/` (builder, manifest, store, GC), `project-types/static/` (first strategy behind the internal ProjectType interface).
- **Dependencies:** M1.
- **Acceptance criteria:** same tree ⇒ same ArtifactId (byte-reproducible packaging: stable file order, mtimes normalized); dirty git tree ⇒ `dirty=true` sealed into manifest, immutable thereafter; tampering with a stored artifact is detected on read (checksum).
- **Risks:** reproducible tar across OSes (path separators, permissions) — normalize aggressively and lock with cross-OS CI fixtures now, or promotion is broken forever.
- **Unit tests:** manifest determinism, include/exclude rules, dirty-flag stickiness, GC respects retention.
- **Integration tests:** build the same fixture repo on Linux + macOS + Windows CI ⇒ identical ArtifactId.
- **Demo:** `udt build` twice → same id; touch a file → new id; `git stash` uncommitted change → dirty flag flips.

## M4 — Tracer Bullet: First Real Deploy (L)

- **Goal:** End-to-end: artifact → transfer → release layout → symlink activation for a static site on one host. No lock, no verify, no rollback yet — *open environments only*, and the CLI says so.
- **Deliverables:** `udt deploy <env>` (tar-over-SSH stream, `releases/<ts>/`, `shared/` links, atomic symlink swap), staged-dir cleanup on failure.
- **Modules:** `pipeline/` (phases, hooks, effect-scope enforcement), `release/` (layout + symlink-swap strategy), transfer in `transport/`.
- **Dependencies:** M2, M3.
- **Acceptance criteria:** pre-activation failure leaves the live site byte-identical (Invariant 6, asserted by hashing the served content before/after an injected failure); activation is a single rename/symlink swap; a plan printed by `udt plan` matches the steps executed 1:1 (Invariant 5); protected envs refuse to deploy with "not yet supported."
- **Risks:** biggest milestone — resist scope creep; shared-path edge cases (nested paths) deferred to M10 where Laravel forces them.
- **Unit tests:** phase ordering, effect-scope declarations (a pre-activation step declaring `remote-live` fails plan validation), release path math.
- **Integration tests:** full deploy to Docker sshd; kill -9 the CLI mid-transfer ⇒ live site untouched, orphan staged dir cleaned on next run.
- **Demo:** deploy a real static site to a VPS container, curl it, deploy a change, watch the swap. **This is the "it's real" moment — use the tool on an actual project from here on (self-dogfooding is the fast-feedback engine of every later milestone).**

## M5 — Journal, Releases, Manual Rollback (M)

- **Goal:** Memory and undo: append-only journal (local + remote), ledger projection, `rollback`.
- **Deliverables:** `udt releases <env>`, `udt rollback <env> [--to <release>]`, retention pruning, `udt logs`.
- **Modules:** `state/` (NDJSON journal, ledger projection), rollback in `release/`, domain events wired through the pipeline.
- **Dependencies:** M4.
- **Acceptance criteria:** ledger is fully reconstructible from journal alone (property test: replay ⇒ identical state); exactly-one-Active enforced; rollback anchor never pruned (Invariant 7); rollback re-runs post-activate hooks and reports old→new release ids; aborted deployments journaled as AbortedClean.
- **Risks:** journal schema is forever — review it like a public API before merging; version the entry format.
- **Unit tests:** ledger replay property tests, retention math (N≥2, anchor protection), event serialization round-trip.
- **Integration tests:** deploy ×3 → rollback → `releases` shows Active on release 2; prune keeps anchor.
- **Demo:** deploy a broken CSS change, `udt rollback staging`, site restored in <5s, `udt releases` tells the story.

## M6 — Lock + Fencing (S/M)

- **Goal:** Concurrency safety: one Deployment per Environment, stale holders fenced out.
- **Deliverables:** automatic lock around deploy/rollback, `udt unlock <env> --steal`, TTL expiry.
- **Modules:** `lock/` (remote lockfile, fencing token sequence), token checks at activate/prune in `release/`.
- **Dependencies:** M5 (tokens are journaled).
- **Acceptance criteria:** second concurrent deploy is refused with holder info; steal increments token and the old holder's activation is refused (Domain Model §10.3 exactly); RollbackFailed holds the lock deliberately; expired lock is reclaimable.
- **Risks:** clock skew between client and host for TTL — use remote host time for lease decisions, never local.
- **Unit tests:** token monotonicity, lease/TTL state machine, steal semantics.
- **Integration tests:** two real CLI processes race against one container — loser refused; steal scenario end-to-end with the stale process attempting activation.
- **Demo:** start a deploy with an artificial sleep, try deploying from a second terminal → refused → `--steal` → first process dies with "stale fencing token."

## M7 — Verification + Auto-Rollback (M)

- **Goal:** Close the safety loop: HTTP checks after activation, automatic restore on failure.
- **Deliverables:** `checks:` config (status/content assertions, direct-to-origin Host-header mode), `autoOnFailedVerify`, exit codes 4 (verify failed) and 5 (rolled back).
- **Modules:** `verify/`, rollback trigger policy in `pipeline/`.
- **Dependencies:** M5, M6.
- **Acceptance criteria:** failed check ⇒ previous release re-active and re-verified within seconds, exit 5, journal shows VerificationFailed → RollbackInitiated(auto) → RollbackCompleted; Inconclusive ≠ Passed (network-down test); verify never mutates the target (read-only assertion).
- **Risks:** flaky checks causing rollback storms — support per-check retries/timeout budget; keep total verify budget bounded and printed in the plan.
- **Unit tests:** check evaluation matrix, retry/timeout budget, Inconclusive policy (warn-on-open / fail-on-protected).
- **Integration tests:** deploy an artifact that 500s ⇒ auto-rollback restores the old one; CDN-style scenario with Host-header origin check.
- **Demo:** ship a deliberately broken build → watch UDT catch it and heal the site without a human.

## M8 — Protected Environments + Secrets + Redaction (M)

- **Goal:** Production-grade safety gates and the secret-handling guarantee.
- **Deliverables:** `protected: true` semantics (dry-run default, `--confirm=<env>`, clean-artifact-only), SecretProvider chain (env / exec-provider / OS keychain), redaction across all output streams.
- **Modules:** `config/secrets/`, protection policy in `pipeline/`, redaction in `report/`.
- **Dependencies:** M7 (protection interacts with verify policy).
- **Acceptance criteria:** dirty artifact → protected env = Rejected before lock acquisition; missing ConfirmationToken = plan printed, nothing executed; a canary secret value planted in config/env **never appears** in stdout, stderr, `--json`, journal, or child-process-captured output (automated leak test greps everything); exec-provider (`op`, `pass`) works cross-platform.
- **Risks:** redaction of values that appear inside remote command *output* (e.g., a server echoing env) — scrub known values from all captured streams; document the residual risk honestly.
- **Unit tests:** provider resolution order, wrapper `toString()` redaction, confirmation-token parsing.
- **Integration tests:** the canary-leak sweep across a full deploy; protected-env rejection matrix (dirty / unconfirmed / both).
- **Demo:** `udt deploy production` → prints plan, refuses politely; `--confirm=production` with a promoted staging artifact → ships.

## M9 — React + Node Project Types, Restart-Swap Activation (M)

- **Goal:** Prove the ProjectType and ActivationStrategy seams with a second and third consumer — the point where "universal" starts being earned.
- **Deliverables:** `type: react` (build command, dist packaging), `type: node` (restart-swap: swap symlink → restart via systemd/PM2 command → health-gate before declaring active).
- **Modules:** `project-types/react/`, `project-types/node/`, `release/strategies/restart-swap`.
- **Dependencies:** M7 (health gate reuses verify), M8.
- **Acceptance criteria:** restart-swap declares itself non-atomic in the plan output; failed health gate after restart ⇒ auto-rollback restarts onto the previous release; React build honors user `build.commands` override; no core module changed to add these types (seam quality gate — if core had to change, the interface was wrong: fix the interface, not the type).
- **Risks:** process-manager diversity (PM2 vs systemd vs Docker) — model "restart command" as target config, don't enumerate managers.
- **Unit tests:** strategy contracts (atomicity declaration, reversibility), packaging include/exclude per type.
- **Integration tests:** Node app container with systemd-like supervisor: deploy, restart, health-gate pass and fail paths.
- **Demo:** deploy an Express app; then deploy a build that crashes on boot → UDT restores the previous release automatically.

## M10 — Laravel + Migration Boundaries (L)

- **Goal:** The hardest activation semantics: PHP/OPcache reload, deep shared paths, and the irreversible-step machinery.
- **Deliverables:** `type: laravel` (composer/npm build, `storage/` + `.env` shared links, FPM reload as mandatory activation step, artisan cache hooks), MigrationBoundary: `--allow-migrations` gate, rollback boundary warning/confirmation.
- **Modules:** `project-types/laravel/`, `release/strategies/symlink-swap` extension (post-swap reload contract), boundary tracking in `state/`.
- **Dependencies:** M9.
- **Acceptance criteria:** after activation, the *new* code is provably executing (e2e asserts a version endpoint — this catches the OPcache trap from the design review); migration step without `--allow-migrations` on protected env = Rejected; rollback across a boundary demands confirmation and journals `MigrationBoundaryCrossed`; nested shared paths survive re-deploys.
- **Risks:** OPcache/realpath behavior varies by FPM config — the e2e container must run a *realistic* FPM setup, not a CLI-PHP shortcut; document required server settings.
- **Unit tests:** boundary bookkeeping in the ledger, shared-path link planning, irreversible-step plan annotation.
- **Integration tests:** full Laravel container (nginx+FPM+MySQL): deploy with migration → rollback attempt → gate fires; version-endpoint proof of reload.
- **Demo:** deploy a Laravel release with a migration, then try `udt rollback` — UDT explains exactly why that needs a human decision.

## M11 — WordPress + Guarded In-Place Strategy + Maintenance Mode (L)

- **Goal:** The messiest real-world target: mutable-state CMS, symlink-less shared hosting fallback, maintenance-mode primitive.
- **Deliverables:** `type: wordpress` (uploads/ shared, `wp-config` preflight, cache hooks), `in-place-sync` activation strategy (guarded: refused on protected envs unless explicitly allowed, loudly non-atomic in plan), maintenance-mode primitive with per-type semantics.
- **Modules:** `project-types/wordpress/`, `release/strategies/in-place-sync`, `release/maintenance/`.
- **Dependencies:** M10.
- **Acceptance criteria:** uploads survive 10 consecutive deploys byte-identical; doctor's symlink probe auto-selects strategy with an explicit warning; maintenance mode raises before and clears after in-place activation (and clears on failure too — no site stuck in maintenance); rollback under in-place-sync restores from the retained release copy.
- **Risks:** WP plugins that write to the codebase at runtime (the mutable-code problem) — detect drift at preflight (checksum live tree vs journal's manifest) and warn; make "drift policy" explicit config rather than pretending it can't happen.
- **Unit tests:** strategy selection logic, maintenance state machine (including failure-path clearing), drift detection math.
- **Integration tests:** symlink-less container scenario end-to-end; kill mid-in-place-sync ⇒ maintenance page still up, site restorable.
- **Demo:** deploy a WP theme change to a "shared hosting" container: maintenance page flashes, uploads intact, drift report clean.

## M12 — CI Mode, Resume, Crash Recovery, 1.0 Contract Freeze (M)

- **Goal:** Make it a tool teams put in pipelines: machine contract, resumability, and frozen public surfaces.
- **Deliverables:** first-class CI mode (non-TTY, no prompts, `--json` event stream with versioned schema), `udt deploy --resume`, startup crash-recovery (finalize interrupted deployments from journal), exit-code contract frozen and documented, plugin-API extraction *proposal* (from the five internal project types — per v2 sequencing this is designed now, shipped in 2.0), docs + ADR sweep.
- **Modules:** `report/ci`, resume logic in `pipeline/` + `state/`, contract docs.
- **Dependencies:** all prior.
- **Acceptance criteria:** every prior demo scenario passes headless in GitHub Actions using only exit codes and JSON events; kill -9 at *every phase boundary* (scripted chaos test) ⇒ next invocation reaches a correct terminal state per Invariant 10; resume skips completed resumable steps and re-runs the rest; JSON event schema versioned and validated.
- **Risks:** freezing contracts too early is the same disease as freezing the plugin API too early — freeze only exit codes + event envelope; keep payloads minor-version-extensible.
- **Unit tests:** resume step-selection logic, event schema conformance, recovery decision table (crashed pre/post activation).
- **Integration tests:** chaos suite (kill matrix across phases × project types), full pipeline run inside a real GitHub Actions workflow in this repo.
- **Demo:** a GitHub Action deploys staging on merge, promotes the same ArtifactId to production on tag — zero humans, fully journaled. Tag **v1.0**.

---

## Sequencing Rationale (why this order)

- **M1–M4 is a tracer bullet** — the riskiest integrations (config→plan→SSH→atomic swap) are proven in the first four milestones on the simplest project type. Everything after hardens or widens a working spine; nothing after M4 can invalidate the core shape cheaply.
- **Safety before breadth (M5–M8 before M9–M11):** rollback, locking, verification, and secrets protect *every* future project type; frameworks added before safety would each ship unsafe.
- **Seams proven by consumers, not speculation:** the ProjectType/ActivationStrategy interfaces face their second and third consumers in M9, their hardest in M10–M11 — exactly the "rule of three" the design review demanded before any public plugin API (M12 proposes it; 2.0 ships it).
- **Fast feedback:** dogfooding starts at M4; every milestone's demo is runnable against Docker in minutes; cross-OS CI from M1 prevents a "Windows port" milestone that would otherwise appear at the end and eat a quarter.

## Cross-Milestone Risk Register (top 5)

| Risk | Impact | Mitigation | Owner milestone |
|---|---|---|---|
| Non-reproducible artifacts across OSes | breaks promotion, the core v2 idea | normalization + cross-OS id-equality CI gate | M3 |
| OPcache serving old code post-swap | silent wrong-version prod | realistic FPM e2e + version-endpoint proof | M10 |
| Secret leakage via captured streams | credential exposure | canary-leak sweep in CI, wrapper redaction | M8 |
| Journal schema regret | forever cost | API-level review + versioned entries | M5 |
| Windows SSH/agent quirks | breaks a core requirement | transport early (M2) + Windows CI always-on | M2 |
