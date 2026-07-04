# Universal Delivery Toolkit — MVP Scope

**Definition of MVP used here:** the smallest slice that a real person would *choose over
rsync-in-a-shell-script* for a real site, and that proves the three architectural bets
(artifact-first, journal-as-truth, honest activation) on production-shaped infrastructure.

**Mapping:** MVP = Roadmap milestones **M1–M5**. Locking (M6), verification (M7), and
protected environments (M8) are the first post-MVP wave — excluded not because they're
optional for 1.0, but because a solo operator deploying a static site gets full value
without them, and they don't de-risk anything M1–M5 hasn't already de-risked.

---

## Goals

1. Deploy a static site over SSH with **zero possibility of a half-deployed live site**, from any of the three desktop OSes.
2. Prove artifact-first end-to-end: build once → content-hashed artifact → deploy → journaled → rollback in seconds.
3. Establish the three forever-contracts early, under review: config schema v1, journal entry format v1, exit-code table.
4. Be dogfoodable: the project's own docs site deploys with the MVP from M4 onward.

## Non-Goals (for the MVP — most arrive in later milestones)

- Being safer than the operator: no confirmation gates, no verification, no locking yet — MVP targets personal/staging sites where the operator is the only operator.
- Framework intelligence (PHP reloads, process restarts, migrations).
- Multi-host, CI mode, resume, secret providers beyond SSH agent/key file.
- Any public extensibility (ADR-005).
- Windows as a *server* target.

## Included Features

| Feature | Notes |
|---|---|
| `init` / `validate` / `plan` | config-only scaffold; schema-validated YAML + overlays; plan mode provably side-effect-free |
| Host-key trust workflow | `target trust`, strict refusal on mismatch (ADR-014) — security is not post-MVP |
| Doctor | local + remote preflight: reachability, disk math, tar & symlink probes |
| Artifact build + store | static project type; content-hash identity; dirty-flag sealing; cross-OS reproducibility |
| Deploy | tar-over-SSH, `releases/` layout, `shared/` links, atomic symlink swap, staged-dir cleanup on failure |
| Journal + releases + rollback | append-only journal (local + remote), `releases`, `rollback [--to]`, retention with protected anchor |
| Structured output | human TTY + `--json`, typed error codes, exit codes 0/1/2/3 |

**Scope clarification — "static" covers more than it sounds:** any project whose deployable
output is a directory of files qualifies via `build.commands` override (a Vite/React/Astro/
Hugo build producing `dist/` is a static deploy). The dedicated `react`/`node` *types* (M9)
add convention-over-configuration, not new capability.

## Excluded Features (explicit, with the milestone that adds them)

- Lock + fencing → M6 (**known MVP risk:** two simultaneous operators can race; acceptable only because MVP audience is solo-operator)
- HTTP verification + auto-rollback → M7
- Protected environments, `--confirm`, secret providers, redaction sweep → M8 (MVP config marks `protected: true` as **rejected with "not yet supported"** — never silently ignored)
- Laravel / WordPress / Node types, restart & in-place strategies, maintenance mode → M9–M11
- CI mode contract, `--resume`, crash-recovery finalization → M12 (MVP behavior after a crash: pre-activation crashes are harmless by construction; the orphan cleanup path must still work)
- rsync accelerator, plugin SDK, integrations, artifact remote store

## Supported Project Types

- **static** (including any static-output build via `build.commands`)

## Supported Platforms

- **Operator:** macOS, Linux, Windows 10+ (Node ≥ 20) — all three in CI from day one.
- **Target:** Linux with SSH, `tar`, and symlink support on the deploy path (doctor verifies all three). Symlink-less and Windows targets: out of scope, detected and refused with a clear message.

## CLI Commands (MVP surface — 10 commands)

```
udt init                      udt build
udt validate                  udt artifacts list|inspect
udt plan <env>                udt deploy <env> [--artifact <id>]
udt doctor <env>              udt releases <env>
udt target trust <env>        udt rollback <env> [--to <release>]
```

## Required Tests (gating subset of 05-TEST-MATRIX)

**P0, MVP-gating:**
T-ART-01/02/04 (reproducibility, dirty flag, determinism) · T-SSH-01/02/03 (trust + injection)
· T-PIPE-01/02/03 (plan purity, plan=execution, effect scopes) · T-CRASH-02 (kill mid-transfer
⇒ live site untouched) · T-JRN-01 (ledger replay) · T-REL-01 (anchor never pruned) ·
cross-OS CLI conformance (M1) · exit-code table for the codes that exist (subset of T-PIPE-04).

**Deliberately deferred with their features:** T-LOCK-\*, T-VER-\*, T-PROT-\*, T-SEC-01/02
(MVP has no secret *providers*; SSH key material still must never print — a narrow redaction
test covers that), T-MIG-\*, chaos kill-matrix beyond T-CRASH-02.

## Demo Scenario (the MVP acceptance demo, ~10 minutes, from a clean laptop)

1. `npm i -g udt` → `udt init` in an existing Astro/Vite site → edit 6 lines of YAML.
2. `udt target trust staging` (fingerprint shown, pinned) → `udt doctor staging` (green table).
3. `udt build` → note the ArtifactId → `git stash pop` a local hack → `udt build` → **dirty flag visibly set**.
4. `udt plan staging` → review steps → `udt deploy staging` → site live; `curl` it.
5. Ship a broken CSS change → `udt rollback staging` → **site restored in under 10 seconds** → `udt releases staging` tells the whole story, including the rollback and who ran it.
6. Kill the CLI mid-deploy (Ctrl-C during transfer) → `curl` shows the site never flickered → re-deploy succeeds and cleans the orphan.

Step 6 is in the demo on purpose: behavior under failure *is* the product.

## Definition of Done

- All MVP-gating tests green on macOS + Linux + Windows CI; e2e suite green against FX-SSHD.
- The three contracts (config schema v1, journal format v1, exit codes) reviewed as public API and frozen-with-minor-extension policy documented.
- Dogfooding: ≥ 2 real sites (project docs site + one personal/client site) deployed exclusively with UDT for ≥ 2 weeks, ≥ 20 deploys, ≥ 2 real rollbacks, zero live-site incidents.
- `protected: true` and unsupported target conditions fail with actionable messages (no silent degradation).
- README + per-command help sufficient for a stranger to complete the demo scenario unassisted (tested on one actual stranger).

## Out of Scope (won't-fix in MVP, tracked for later or never)

- Everything in Excluded Features, plus: web UI/dashboards, notifications, DB/media sync between environments (never — ADR-008 territory), FTP-only hosts, build caching/remote build execution, telemetry.

## Success Metrics

| Metric | Target | Why this measures "useful" |
|---|---|---|
| Time from `npm i -g` to first successful deploy (new user, existing static site) | < 15 min | beats writing the rsync script |
| Rollback latency (command → old site serving) | < 10 s | the headline safety payoff |
| Live-site integrity incidents during dogfooding (half-deployed/blank site) | 0 | invariant 6, measured not asserted |
| Cross-OS ArtifactId equality in CI | 100% of builds | the artifact-first bet, continuously proven |
| Deploys where journal fully explains state (`releases` matches reality) | 100% | journal-as-truth bet |
| Stranger-test completion of demo scenario without help | ≥ 1 of 1 | docs are part of the product |

If the first three metrics hold for two weeks of dogfooding, proceed to M6–M8 (the safety
wave) with confidence that the spine is right. If they don't, fix the spine before widening —
that is the entire reason the MVP is this small.
