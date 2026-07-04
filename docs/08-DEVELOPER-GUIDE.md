# Universal Delivery Toolkit — Developer Guide

**Audience:** anyone writing code in this repo — including future-you and AI assistants.
**Companions:** 03-DOMAIN-MODEL (the language), 05-TEST-MATRIX (the safety net), 06-ADRs (the why).

---

## 1. Project Philosophy

Five rules that outrank any other convention in this guide:

1. **We ship a safety tool. Boring is a feature.** Prefer the obvious implementation over the clever one; prefer a duplicated three-liner over a premature abstraction. Cleverness budget is spent on invariants, not on code golf.
2. **The domain model is law.** If code and 03-DOMAIN-MODEL disagree, one of them is a bug — and it's usually the code. Changing the model means changing the doc *first*, in the same PR, with an ADR if it's structural.
3. **Invariants are tests, not comments.** A new invariant lands with its test (05-TEST-MATRIX gets a row) or it doesn't land. "This should never happen" in a comment is a spec for a missing test.
4. **Speak the ubiquitous language everywhere** — code, tests, commits, errors. An Artifact is *built and sealed*; a Release is *staged and activated*; a Deployment *runs*. A PR that "deploys an artifact to a release" will be asked to rename things before it's reviewed for logic.
5. **AI writes code here; humans own contracts.** AI-generated code is welcome and expected (it's how this project is built). But the three forever-contracts — config schema, journal format, exit codes — and all ADRs require human-reviewed, deliberate changes. Runtime never depends on AI (ADR-006).

## 2. Folder Structure (and what may live where)

```
udt/
├── src/
│   ├── cli/            # command definitions, flag parsing, help text. NO LOGIC.
│   ├── config/         # loader, schema, overlays, secret providers, ConfigRevision
│   ├── domain/         # entities, value objects, state machines, domain events.
│   │                   # Pure. No I/O. No imports from any other src/ dir.
│   ├── pipeline/       # phases, hook points, plan/execute, effect-scope enforcement
│   ├── artifact/       # builder, manifest, store, GC
│   ├── transport/      # ssh session, command builder, tar streaming, trust store
│   ├── release/        # remote layout, activation strategies, retention
│   ├── lock/           # lock + fencing tokens
│   ├── verify/         # http checks (post-MVP)
│   ├── state/          # journal, ledger projection, audit
│   ├── report/         # logger, redaction, tty/json renderers
│   └── project-types/  # static/ react/ node/ laravel/ wordpress/
├── schemas/            # JSON Schemas: config v1, journal entries v1, json-event envelope
├── test/
│   ├── unit/           # mirrors src/ 1:1
│   ├── integration/    # real sshd containers, real CLI subprocess
│   ├── e2e/            # full scenarios per project type (doubles as conformance suite)
│   ├── chaos/          # kill-matrix harness and scenarios
│   └── fixtures/       # FX-* from 05-TEST-MATRIX
└── docs/adr/           # one file per ADR, numbered, immutable once accepted
```

Litmus test for placement: *"could this function ever need a socket, the filesystem, or a
clock?"* If never → probably `domain/`. If yes → it lives in the module that owns that
resource, and `domain/` defines the shape of what it returns.

## 3. Coding Conventions

- **TypeScript strict mode, no exceptions.** `any` is a lint error; `unknown` + narrowing at boundaries (config parsing, journal reads, remote output).
- **Errors are typed and coded.** Every thrown error is a subclass with a stable `UDT-E-####` code, a human message, and a `remediation` hint. Throwing a bare `Error` fails lint. Codes are append-only (never renumber).
- **No side effects at import time.** Importing any module must be free — no connections, no reads, no singletons doing work. Everything starts from an explicit call.
- **Determinism discipline:** no `Date.now()`, `Math.random()`, or env reads in domain or planning code paths — inject a clock/context. (This is what makes plan-equality and replay tests possible.)
- **Async:** promises + async/await only; no event-emitter APIs across module boundaries (domain events are *values* passed to the journal, not Node EventEmitter traffic).
- **Immutability by default:** value objects and sealed manifests are frozen; functions take and return readonly types unless mutation is the point.
- **Comments explain *why*, names explain *what*.** A comment restating the code is deleted in review; a missing comment on a non-obvious safety decision blocks review.

## 4. Naming Conventions

- **Domain vocabulary is mandatory and exclusive:** `ArtifactId`, `ReleaseLedger`, `FencingToken`, `MigrationBoundary` — never synonyms (`BuildId`, `DeployHistory`, `LockVersion`). The glossary in 03 §0 is the allowlist; extending it is a doc change first.
- Files: `kebab-case.ts`; one primary export per file, named the same (`release-ledger.ts` → `ReleaseLedger`).
- Types/classes `PascalCase`; functions/values `camelCase`; constants `SCREAMING_SNAKE` only for true constants (error codes, phase names).
- Domain events are **past-tense facts**: `ReleaseActivated`, never `ActivateRelease` (that's a command) or `ReleaseActivation` (that's a noun soup).
- State machine states are adjectives/participles matching 03 exactly: `Sealed`, `Staged`, `RollingBack`.
- Test names state the invariant, not the method: `"pruning never removes the rollback anchor"`, not `"test prune()"`.
- CLI flags: `--kebab-case`; destructive/confirming flags name their object (`--confirm=production`, `--allow-migrations`) per ADR-010.

## 5. Dependency Rules

**Internal (lint-enforced import boundaries — the M2/ADR-005 promise):**

```
cli → pipeline, config, report            (cli imports nothing else)
pipeline → domain, all service modules
project-types/*, release, transport, artifact, lock, verify, state → domain, report
domain → NOTHING inside src/
report → domain (types only)
```

- Nothing imports `cli/`. Nothing imports a `project-types/*` sibling. `domain/` imports nothing.
- Cross-module communication is: call downward through interfaces, report upward through returned values and domain events. No module reaches *around* the pipeline to another service.
- Violations are CI failures, not review comments.

**External (npm):**

- Adding a runtime dependency requires justification in the PR description (what it does, why not stdlib/50 lines, weekly-download & maintenance sanity check). Target: runtime deps countable on two hands.
- No native/binary runtime deps (ADR-001/004 rationale). No install scripts — enforced by npm config.
- Dev dependencies are freer, but the e2e/chaos harness must run with Docker + Node alone.

## 6. Module Boundaries (ownership map)

| Module | Owns exclusively | Must never |
|---|---|---|
| `config` | parsing, schema, overlays, SecretRefs | resolve a secret for anyone but transport/pipeline at execution time |
| `domain` | meaning: types, state machines, invariant predicates | perform I/O, format output |
| `pipeline` | phase order, hook points, effect-scope enforcement, plan/execute equality | know framework specifics |
| `artifact` | manifest determinism, sealing, store integrity | know where artifacts get deployed |
| `transport` | every byte to/from a remote host; escaping; trust | be bypassed (no other module may open a connection — lint + review) |
| `release` | remote layout, activation strategies, retention | decide *whether* to activate (pipeline + lock decide) |
| `lock` | tokens, leases | be optional in any live-effect path |
| `state` | journal writes/reads, ledger projection | be written to except via domain events |
| `report` | all human/machine output, redaction | leak a resolved secret (it's the last line of defense, not the only one) |
| `project-types/*` | detection, build recipe, packaging rules, hooks, strategy choice | touch transport directly; modify core to exist (M9 seam gate) |

## 7. How to Add a New Module

1. Write a one-page mini-ADR: what it owns, its inputs/outputs, which existing module currently suffers from its absence. If no module suffers, you don't need it (see philosophy #1).
2. Define its interface in terms of domain types; add it to the dependency-rule table and lint config *in the same PR*.
3. Land skeleton + unit tests first; wire into the pipeline behind a hook point second.
4. Add its rows to 05-TEST-MATRIX if it carries or touches an invariant.
5. If it changes any forever-contract (config/journal/exit codes): full ADR + human contract review.

## 8. How to Add a New Transport

Transports implement the internal Transport interface: *connect (trust-checked), execute
(argv array), streamUpload, close* — plus capability declarations (`supportsStreaming`,
`requiresRemoteTar`, …) that doctor and the planner consume.

1. Start from the conformance checklist: T-SSH-01/02/03 equivalents must pass for *your* transport — trust model, hard-stop on identity change, injection suite. A transport that can't express host identity pinning needs an ADR explaining its trust story before any code.
2. Implement capability probes for doctor (what must be true on the remote side?).
3. Add an integration fixture container (`FX-<NAME>`) and wire the shared transport test suite against it — the suite is transport-agnostic on purpose.
4. Effect-scope enforcement is non-negotiable: every operation declares local/remote-staging/remote-live, and the pipeline's guard must be able to veto (T-PIPE-03).
5. Update doctor's remediation hints and the docs' supported-targets table.

## 9. How to Add a New Project Type

The seam is deliberately small (ADR-005): *detect, buildSteps, packagingRules,
sharedPathDefaults, activationStrategy + its parameters, hooks (pre/post-activate),
verificationDefaults, irreversible-step declarations.*

1. **Read M9's seam-quality gate first: if adding your type requires touching `src/` outside `project-types/<yours>/`, stop — the seam is wrong; fix the seam in its own PR with an ADR note.**
2. Copy the structure of the nearest existing type (static → SPA-like; laravel → PHP-like).
3. Declare honesty up front: is your activation atomic? Which steps are irreversible? These declarations drive plan output, protected-env policy, and the boundary machinery — wrong declarations are safety bugs, not typos.
4. Build the e2e fixture container that runs your framework *realistically* (the FX-LARAVEL lesson: CLI-PHP would have hidden the OPcache bug; a real FPM setup caught it).
5. Required tests: packaging determinism (T-ART-04 pattern), shared-path survival (T-REL-02 pattern), full deploy + rollback e2e, and — if you declared irreversible steps — the boundary gate (T-MIG-01/02 pattern).
6. Docs: a quickstart page and the "server requirements" list doctor will check.

## 10. How to Write Tests

- **Test the invariant, not the implementation.** Assert on journals, ledgers, served content, and exit codes — not on internal call sequences. Mock-heavy tests that break on refactor and pass on real bugs are negative-value; reviewers will reject them.
- **The pyramid here:** unit (fast, pure — domain state machines are ideal property-test targets) → integration (real CLI subprocess, real sshd container; no mocked SSH ever) → e2e (scenario per project type) → chaos (kill-matrix; scenarios from FX-CHAOS).
- **Every bug fix starts with the failing test** that would have caught it, at the *lowest* layer that can express it. No test, no fix merged.
- **Determinism:** tests inject clock/random/env. A flaky test is quarantined within 24h and fixed or deleted within a week — a flaky safety suite is worse than a missing one, because it trains people to re-run until green.
- **Fixtures are shared property:** extend FX-* rather than hand-rolling per-test containers; new fixtures get a row in 05's inventory.
- **Canary discipline:** anything touching secrets adds its path to the canary-leak sweep (T-SEC-01) rather than writing a private redaction test.

## 11. Contribution Guide

**Workflow**

1. Issue first for anything non-trivial — one paragraph: problem, proposed direction, which docs/contracts it touches.
2. Branch from `main`; `main` is always releasable (every roadmap milestone keeps a working CLI — that property survives at PR granularity too).
3. PRs are small and single-purpose. A PR that changes a contract *and* a feature will be split.
4. PR description answers: what invariant/behavior changed? which tests prove it? which docs were updated? Conventional commits (`feat:`, `fix:`, `docs:`, `test:`, `refactor:`).

**Review gates (CI-enforced where possible)**

- Unit + integration green on macOS/Linux/Windows; e2e green on Linux.
- Import-boundary lint, error-code lint, no-`any` lint.
- Schema diffs (config/journal/events) flagged automatically → require the `contract-change` label and a second human reviewer.
- Docs updated in the same PR (domain model for meaning changes, ADR for decisions, test matrix for invariants). "Docs later" is a rejected PR state.

**Review culture**

- Review the change's *safety story* first, style last. The question is "what does this do during a crash, a race, or a lie from the network?" — style nits don't block, safety gaps do.
- Disagreements about direction resolve in the issue/ADR, not in PR comment threads.
- Be direct about problems and generous about effort — the design-review tone of doc 02 is the house style for architecture, not for treating contributors.

**Releases**

- Semver against the three public contracts (CLI surface + exit codes, config schema, journal/event formats). Internal interfaces are not public API until the 2.0 SDK (ADR-005).
- Every release: changelog entry per user-visible change, upgrade note if any contract gained fields.
