# Universal Delivery Toolkit — Architecture Decision Records

**Scope:** every decision that shaped v2 (docs 01–05). One ADR per decision; supersessions noted.
**Statuses:** Accepted · Accepted-with-revisit · Superseded.

---

## ADR-001 — Node.js/TypeScript instead of Go

- **Status:** Accepted
- **Context:** Cross-platform CLI (macOS/Linux/Windows); team background is frontend engineering; targets include Node/React tooling natively; long-term goal is a plugin ecosystem.
- **Problem:** Go produces a dependency-free single binary and trivially cross-compiles; Node requires a runtime on every machine and has a heavier supply-chain surface. Which matters more?
- **Options considered:** (a) Go single binary; (b) Node.js/TypeScript; (c) PHP (fits WP/Laravel users); (d) Rust.
- **Decision:** Node.js ≥ 20 LTS with TypeScript.
- **Rationale:** The team maintains what the team knows — maintainability was explicitly ranked above single-binary distribution. In-process plugin loading (the 2.0 goal) is natural in Node and painful in Go (subprocess/gRPC plugins). The tool's own build steps for React/Node projects share the ecosystem. PHP fails the React/Node half of the audience; Rust fails the team-velocity test.
- **Consequences:** Node must be present on operator machines (not on targets — transport is pure protocol); npm supply-chain risk must be actively managed (lockfiles, no install scripts, minimal deps); pure-JS ssh2 chosen partly to avoid native-binary pain (see ADR-004).
- **Revisit when:** plugin ecosystem fails to materialize by 2.x *and* distribution friction is a measured adoption blocker — then a compiled rewrite of the kernel becomes discussable.

## ADR-002 — Artifact-first deployment (build once, promote immutable artifacts)

- **Status:** Accepted — the defining decision of v2
- **Context:** v1 built on whatever machine ran `deploy`; design review W1 showed deployed bytes then depend on the operator's laptop.
- **Problem:** Without artifact identity, "deploy commit X" is unreproducible, unauditable, and unpromotable; rollback targets are "whatever someone built that day."
- **Options considered:** (a) build-inside-deploy (v1); (b) artifact-first with content-addressed store; (c) require external CI to produce artifacts (tool only ships them).
- **Decision:** (b). `build` seals an immutable, content-hashed Artifact; `deploy` ships an Artifact; protected environments accept only clean-tree artifacts and support `--artifact` promotion.
- **Rationale:** Identity = content hash makes reproducibility testable (T-ART-01) rather than aspirational; promotion staging→prod ships *provably* identical bytes; rollback and audit become statements about artifacts, not hopes. Option (c) was rejected as v1-hostile (solo devs without CI are a core audience) but remains compatible — CI is just another operator.
- **Consequences:** Packaging must be byte-reproducible across OSes (normalization burden, cross-OS CI gate); artifact storage and GC become domain concerns; dirty-tree builds are permanently second-class.
- **Revisit when:** never in substance; storage backend (local dir vs remote store) may evolve.

## ADR-003 — Journal as source of truth; ledger is a projection

- **Status:** Accepted
- **Context:** The tool must answer "what is live, who deployed it, what happened" — including after crashes — and support rollback bookkeeping (migration boundaries, anchors).
- **Problem:** Mutable state files (v1's single JSON) suffer read-modify-write races, can't represent history, and make crash recovery guesswork.
- **Options considered:** (a) mutable state file; (b) append-only event journal with derived projections; (c) SQLite on the remote host.
- **Decision:** (b). Append-only NDJSON journal per environment; the ReleaseLedger (Active pointer, boundaries, retention) must be reconstructible from the journal alone — enforced by property test (T-JRN-01).
- **Rationale:** Crash recovery (T-CRASH-*) is only sound if the record survives the crash and admits exactly one interpretation; append-only makes audit tamper-evident by construction; "replayable" is a testable invariant, "consistent state file" is not. SQLite rejected: a binary dependency on every target contradicts the shared-hosting audience.
- **Consequences:** Journal entry schema is a forever-contract (versioned from day one, reviewed like a public API); compaction must preserve outcomes; every feature must express its state changes as events.
- **Revisit when:** journals grow beyond compaction's comfort (thousands of deploys/env) — consider archival tiers, never mutation.

## ADR-004 — tar-over-SSH baseline transport; rsync as optional accelerator

- **Status:** Accepted (supersedes v1's rsync-only)
- **Context:** Windows is a first-class operator platform; rsync is not natively present there. Artifact-first (ADR-002) changed the shape of what's transferred.
- **Problem:** v1's rsync dependency contradicted the cross-platform requirement (review W4).
- **Options considered:** (a) rsync required; (b) SFTP file-by-file; (c) tar-stream-over-SSH via pure-JS ssh2; (d) bundle an rsync binary.
- **Decision:** (c) as baseline; rsync auto-detected as an optional delta accelerator for huge trees.
- **Rationale:** Artifact-first means shipping one compressed blob — streaming it beats rsync's tree-diffing for the common case and works wherever Node works. SFTP-per-file is slow for many small files (WP has tens of thousands). Bundling rsync means shipping native binaries per platform — the exact pain ADR-001 chose to avoid.
- **Consequences:** Remote side needs `tar` (preflight-checked by doctor — near-universal on the target OSes); delta-efficient re-deploys of huge unchanged trees are worse than rsync until the accelerator kicks in.
- **Revisit when:** measured transfer times on real projects show blob-shipping is a top user complaint despite the accelerator.

## ADR-005 — No public Plugin SDK in v1; project types and transports are in-repo strategies

- **Status:** Accepted-with-revisit (SDK planned for 2.0)
- **Context:** Extensibility is a stated product goal; v1 designed manifests, SDK package, and API version negotiation upfront.
- **Problem:** Every symbol exposed to plugins is a permanent contract, signed before knowing what plugins need (review W2) — plus in-process third-party code with SSH credentials is a security liability with zero users to justify it (review X1).
- **Options considered:** (a) SDK first (v1); (b) in-repo strategies behind internal interfaces, extract SDK after five real implementations; (c) out-of-process plugins (exec/JSON-RPC) for isolation.
- **Decision:** (b). Ship one npm package; ProjectType, ActivationStrategy, Transport, SecretProvider are internal seams; SDK extracted at 2.0 from what five project types actually required. Roadmap M9 enforces a seam-quality gate ("adding a type must not change core").
- **Rationale:** Rule of three; interfaces discovered from consumers beat interfaces speculated for them. Deleting SDK/manifest/version-negotiation cut ~⅓ of v1 scope with zero user-facing loss. Option (c) stays open as the *security* answer when third-party plugins arrive.
- **Consequences:** Third parties cannot extend v1 without forking; internal module boundaries must be lint-enforced now so extraction stays mechanical; the e2e suite doubles as the future conformance suite.
- **Revisit when:** 2.0 planning, or earlier if ≥3 credible external contributors are blocked on the seam.

## ADR-006 — Deterministic execution; no AI at runtime

- **Status:** Accepted (product constraint, elevated to architecture)
- **Context:** AI assists *development* (authoring plugins, templates, tests). The question was whether any runtime behavior may depend on a model.
- **Problem:** Deployment demands reproducibility, auditability, and offline operation. Model-dependent behavior is non-deterministic, network-dependent, and unexplainable in an incident review.
- **Options considered:** (a) AI-assisted runtime decisions (e.g., "smart" failure diagnosis, auto-generated fixes); (b) strictly deterministic runtime, AI only at dev time.
- **Decision:** (b). Same inputs (config revision + artifact + environment state) ⇒ same plan, same behavior. No module may take a network dependency on an inference service.
- **Rationale:** "Execution equals Plan" (Invariant 5) is incompatible with runtime improvisation; the safety model rests on humans approving a plan that is exactly what runs. Error remediation *hints* are static, curated text — helpful without being generative. This is also what makes the chaos suite meaningful: deterministic systems can be exhaustively kill-tested.
- **Consequences:** Diagnosis features are bounded by what rules can express; the tool will feel less "magic" than AI-native competitors — accepted deliberately.
- **Revisit when:** Only for strictly *advisory, offline-optional* layers (e.g., explaining a journal), never for plan construction or execution.

## ADR-007 — Domain-Driven Design for the core

- **Status:** Accepted
- **Context:** The domain has genuinely hard consistency rules (one Active release, fencing, boundaries) and a vocabulary that was drifting ("deploy," "release," "rollback" meant different things in different sentences).
- **Problem:** Without an explicit model, invariants live implicitly in procedural code and die in refactors.
- **Options considered:** (a) transaction-script CLI (procedures over shared state); (b) DDD: aggregates, value objects, domain events, ubiquitous language.
- **Decision:** (b), scoped honestly: full DDD rigor for the Delivery context; Configuration and Observation stay lightweight.
- **Rationale:** The dangerous bugs in deploy tools are invariant violations under concurrency and crash — exactly what aggregate boundaries and state machines are for. The ubiquitous language ("Artifact is a thing, Release is a place") already caught real design errors (v1 conflated them). Domain events give the journal (ADR-003) its vocabulary for free.
- **Consequences:** More upfront design (docs 03); contributors must learn the language (enforced by the glossary and review); some ceremony where a script would do — contained by not DDD-ifying config parsing and rendering.
- **Revisit when:** never wholesale; individual aggregate boundaries revisit with evidence (e.g., multi-host may split ReleaseLedger).

## ADR-008 — Rollback is code-only; migration boundaries gate the exceptions

- **Status:** Accepted
- **Context:** Users expect "rollback" to mean "make it like before." Databases, uploads, queues, and external side effects make that promise a lie.
- **Problem:** A tool that claims full rollback will eventually reverse code around a schema migration and corrupt data while reporting success — the worst possible false-positive.
- **Options considered:** (a) claim full rollback with DB snapshot/restore; (b) code-only rollback, loudly scoped, with irreversible steps creating explicit boundaries; (c) no rollback (forward-fix only).
- **Decision:** (b). Rollback = re-activating a retained prior Release. Steps declared `irreversible` create MigrationBoundaries; crossing one backwards requires explicit human confirmation; auto-rollback halts at boundaries (FailedLive + held lock).
- **Rationale:** Honesty as a design principle: guarantee what is guaranteeable, gate what isn't. DB snapshot/restore (a) is operationally fantasy on shared hosting and dangerous everywhere (restore loses writes). Pure forward-fix (c) throws away the cheap, safe 95% case (bad CSS, broken build). Doctrine for schema: expand/contract migrations.
- **Consequences:** Users must be educated that rollback ≠ time machine (CLI output does this at the moment it matters); boundary bookkeeping must survive journal compaction (T-MIG-03).
- **Revisit when:** never for the core claim; per-project-type *data* helpers (e.g., WP uploads snapshots) may ship as explicitly separate, explicitly best-effort features.

## ADR-009 — Per-environment Lock with fencing tokens

- **Status:** Accepted
- **Context:** Two operators (or an operator plus CI) deploying one environment concurrently; stalled processes resuming after being presumed dead.
- **Problem:** Mutual exclusion via lockfile alone fails the zombie case: a stale holder that wakes up after a steal can still write. Review S2 rated this a missing *module*, not a feature.
- **Options considered:** (a) advisory lockfile only; (b) lockfile + TTL; (c) lockfile + TTL + monotonic fencing tokens checked at every live effect.
- **Decision:** (c). Token issued at acquisition; activation, reactivation, and prune verify the token; steal increments it, permanently fencing the old holder. TTL judged on remote host clock. RollbackFailed deliberately holds the lock.
- **Rationale:** (a) and (b) both admit the zombie write — TTL expiry plus a slow network is enough. Fencing makes staleness *checkable at the moment of effect*, which is the only place it matters. Holding the lock on RollbackFailed encodes an SRE judgment: a broken environment must not accept automated traffic of any kind until a human acts.
- **Consequences:** Every live-effect code path must carry and verify the token (enforced by T-LOCK-02/05); lock state is journaled; `--steal` exists and is deliberately scary.
- **Revisit when:** multi-host environments — the lock likely stays per-environment, but token verification moves to per-host effects.

## ADR-010 — Protected environments: confirmation + clean artifacts + plan-by-default

- **Status:** Accepted
- **Context:** "Safe by default" had to be made concrete (v1 principle 3), especially for production.
- **Problem:** The most common deploy disaster is the right command against the wrong environment, or the wrong bytes against the right one.
- **Options considered:** (a) `--force`-style opt-out safety (default allows, flag blocks); (b) interactive confirmation prompts; (c) protected flag ⇒ plan-mode default, explicit `--confirm=<env>` naming the environment, clean-artifact-only.
- **Decision:** (c). Bare `udt deploy production` prints the plan and exits 0 having touched nothing; execution requires `--confirm=production` (the operator must *type the environment's name*); dirty artifacts are rejected before lock acquisition; non-atomic activation strategies refused by default.
- **Rationale:** Naming the target in the confirmation defeats muscle-memory accidents in a way `--yes` never can; plan-by-default turns the dangerous path into a review artifact; doing rejection *before* lock acquisition means safety checks can't deny service to valid deploys. Interactive prompts (b) fail in CI (hangs) — CI gets the same flag, no prompts ever (T-PROT-05).
- **Consequences:** Slight friction on every prod deploy — the point, and it's one flag; ConfirmationTokens are journaled, making "who approved this" a query.
- **Revisit when:** if users demonstrably wrap the flag in aliases to defeat it, the model needs rethinking rather than tightening.

## ADR-011 — Linear pipeline with named hook points; no DAG engine

- **Status:** Accepted
- **Context:** v1 flirted with a DAG step engine; the review called it unnecessary complexity.
- **Problem:** Generality vs auditability: a DAG can express anything, including execution orders no human reviewed.
- **Options considered:** (a) DAG with dependency resolution; (b) fixed linear phases (resolve→…→finalize) with named hook points for strategy-contributed steps.
- **Decision:** (b). Parallelism, when it comes, is across *hosts* within a phase — never across steps.
- **Rationale:** The plan a human approves must read top-to-bottom as what will happen (Invariant 5 again); phase-boundary error semantics ("nothing live before activate") depend on a total order; every real deploy tool's flow *is* linear — the DAG was speculative generality.
- **Consequences:** Exotic workflows (parallel multi-artifact orchestration) are out of scope — accepted; hook points are the extension surface and must be named/stable.
- **Revisit when:** a concrete, paying use case requires intra-phase step parallelism *and* can define reviewable semantics for it.

## ADR-012 — YAML + JSON Schema configuration; secrets only by reference

- **Status:** Accepted
- **Context:** Config is the product's primary UI; audience spans frontend devs to WP freelancers.
- **Problem:** Balance human ergonomics, validation quality, editor support, and keeping credentials out of repos.
- **Options considered:** (a) JS/TS config files (executable); (b) JSON; (c) YAML validated by published JSON Schema, JSON accepted; TOML considered briefly.
- **Decision:** (c), with `$schema` for editor autocomplete, per-environment overlay files, deterministic merge, and a hard rule: secret-looking literals fail validation — only `${secret:NAME}` references resolved through the SecretProvider chain (env / exec-provider / OS keychain).
- **Rationale:** Executable config (a) destroys plan determinism (ADR-006) and auditability — config that can compute can lie; JSON lacks comments, which real ops config needs. Schema-first gives pointed errors (T-CFG-01) and free editor tooling. Secrets-by-reference makes the redaction guarantee (T-SEC-*) enforceable at the boundary instead of by hope.
- **Consequences:** YAML's own footguns (indentation, implicit typing) mitigated by strict schema + strict parser mode; config expressiveness is bounded — deliberate.
- **Revisit when:** plugin-contributed config fragments (2.0) stress-test schema composition.

## ADR-013 — Activation is a per-project-type strategy with honest atomicity claims

- **Status:** Accepted (supersedes v1's universal symlink swap)
- **Context:** Review W3: symlink swap is not atomic in effect for PHP (OPcache realpath cache) or Node (process restart), and impossible on symlink-less hosts.
- **Problem:** One "atomic" mechanism that quietly isn't, across half the supported stacks, is worse than several honest ones.
- **Options considered:** (a) symlink swap everywhere + hope; (b) strategy per context: `symlink-swap` (+ mandatory FPM reload for PHP), `restart-swap` (health-gated), `dir-rename-swap`, `in-place-sync` (guarded, loudly non-atomic).
- **Decision:** (b). Each strategy declares whether it is atomic; the plan prints the claim; non-atomic strategies are refused on protected environments unless explicitly allowed; doctor's capability probe selects the fallback with a warning.
- **Rationale:** "Atomic" became a *checked declaration* instead of a hope — T-MIG-04 proves new code is actually executing post-swap, which is the assertion users actually care about. The strategy seam is also the second proof-point for the plugin architecture (ADR-005).
- **Consequences:** More strategies to test (each with its own e2e fixture); per-stack server requirements (FPM reload rights) documented and preflight-checked.
- **Revisit when:** new target classes (containers, serverless) arrive — they become new strategies, which is the point.

## ADR-014 — Strict SSH host-key trust; no interactive override

- **Status:** Accepted
- **Context:** The tool carries production credentials to hosts it connects to. Naive implementations set `StrictHostKeyChecking=no` (review X4).
- **Problem:** First-connect and key-change are the two moments MITM happens; interactive "continue anyway?" prompts train users to click through.
- **Options considered:** (a) accept-new (TOFU, silent); (b) prompt on mismatch; (c) strict: explicit `udt target trust` pins the fingerprint; any mismatch is an unconditional hard stop.
- **Decision:** (c). Untrusted targets receive no bytes and no commands (Invariant 12); key rotation is handled by an explicit re-trust command, never inline.
- **Rationale:** Security decisions belong in deliberate commands, not in the middle of a deploy where the operator's incentive is to make the error go away. T-SSH-02 exists precisely to verify there is no soft path.
- **Consequences:** One extra command on first target setup; legitimate host-key rotations require a deliberate step — a feature, not a bug.
- **Revisit when:** SSH certificate authorities (CA-signed host keys) demand support for fleet use cases — an *addition*, not a relaxation.

## ADR-015 — Deploy from anywhere (operator machines are untrusted builders; artifacts are the trust boundary)

- **Status:** Accepted (corollary of ADR-002, recorded because it's asked constantly)
- **Context:** Should the tool *require* CI, or support laptop deploys?
- **Problem:** Laptop deploys are the audience's reality (freelancers, small teams) but are exactly what made v1 unreproducible.
- **Options considered:** (a) require CI; (b) allow laptop deploys unrestricted; (c) allow deploys from anywhere, but move all trust to the artifact: clean-tree seal, content-hash identity, journaled initiator, protected-env gates.
- **Decision:** (c). Where you run `udt` from is irrelevant; *what* you ship is verifiable.
- **Rationale:** Meets users where they are without inheriting laptop entropy; makes graduating to CI a zero-migration step (CI just runs the same commands — M12's demo); the dirty-flag rule means the only thing a laptop can't do is ship uncommitted code to production.
- **Consequences:** Toolchain fingerprint is recorded in the manifest, but local toolchain *variance* can still produce different (honest, differently-hashed) artifacts — surfaced, not hidden.
- **Revisit when:** if manifest data shows rampant toolchain drift causing confusion, add optional toolchain pinning to config.

---

## Decision → Document Traceability

| ADR | Originates in | Verified by |
|---|---|---|
| 001 Node.js | 02 (clarified requirements) | Windows CI from M1 |
| 002 Artifact-first | 02 §W1 | T-ART-01..05, T-PROT-03 |
| 003 Journal truth | 02 §S3, 03 §7.9 | T-JRN-01..04 |
| 004 tar-over-SSH | 02 §W4 | M4 e2e, doctor probes |
| 005 No SDK in v1 | 02 §W2/X1 | M9 seam gate |
| 006 No AI runtime | brief + 03 Invariant 5 | T-PIPE-02 |
| 007 DDD | 03 | glossary + aggregate tests |
| 008 Code-only rollback | 01 §9, 02, 03 §1.10 | T-MIG-01..03 |
| 009 Lock + fencing | 02 §S2, 03 §1.13 | T-LOCK-01..05 |
| 010 Protected envs | 01 §1, 03 Invariant 3 | T-PROT-01..05 |
| 011 Linear pipeline | 02 §7 | T-PIPE-02/03 |
| 012 YAML + schema | 01 §6, 02 §X2 | T-CFG-01, T-SEC-04 |
| 013 Activation strategies | 02 §W3 | T-MIG-04, T-CRASH-05 |
| 014 Strict host trust | 02 §X4 | T-SSH-01/02 |
| 015 Deploy from anywhere | 02 §W1 + roadmap M12 | T-PROT-03, M12 demo |
