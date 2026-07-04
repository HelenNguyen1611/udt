# Universal Delivery Toolkit — Coding Standards

**Relationship to other docs:** 08 (Developer Guide) says what goes where; 09 (Bootstrap)
enforces what machines can enforce; this document covers what machines *can't* — the patterns
reviewers hold the line on. When a rule here is automatable, it graduates into 09's lint
config and gets one line here instead of a paragraph.

---

## 1. TypeScript

- **Make illegal states unrepresentable.** Domain state machines are discriminated unions, not enums-plus-flags. A `Deployment` in `Verifying` state *has* a `VerificationReport` in progress; one in `Planned` state structurally *cannot* have one. If a bug requires an impossible state to occur, the type system should have been the test that caught it.
- **Branded types for every domain identifier.** `ArtifactId`, `ReleaseId`, `FencingToken`, `EnvironmentName` are branded strings/numbers, not raw primitives. Passing a `ReleaseId` where an `ArtifactId` goes must be a compile error — these confusions are exactly the bug class (thing vs place, 03 §1.5) the domain model exists to prevent.
- **Parse, don't validate.** Raw input (config files, journal lines, remote command output, CLI args) enters as `unknown` and crosses into typed land through exactly one parsing function per source, which returns domain types or a coded error. No function past the boundary accepts "maybe-valid" data — no defensive re-checking downstream.
- **`readonly` is the default.** Arrays and objects crossing a function boundary are readonly unless mutation is the documented purpose. Value objects are deep-frozen at construction.
- **No type assertions (`as`) outside parsers and tests.** An `as` in business logic is a suppressed type error. The two legitimate homes: the unknown→typed boundary (with an adjacent runtime check) and test fixtures.
- **Exhaustiveness is mandatory** (lint-enforced switch checks) — every `switch` over a state or event type ends with a `never` assertion so adding a state breaks compilation everywhere that state matters. This is how the compiler co-maintains the state machines in 03 §4.

## 2. Error Handling

- **Two kinds of failure, two mechanisms.** *Expected domain outcomes* (verification failed, lock held, dirty artifact rejected) are **return values** — typed results the pipeline reasons about. *Defects and environmental failures* (broken pipe, ENOSPC, bug) are **thrown** coded errors. The test: if 04's roadmap has an exit code or the journal has an event for it, it's a result, not an exception.
- **Every thrown error is a `UdtError` subclass** with: stable code (`UDT-E-####`, append-only registry in one file), human message, `remediation` hint, `cause` chain, and the phase it occurred in. Bare `throw new Error` is lint-banned (09 §4).
- **Wrap at boundaries, never blindly re-throw.** Catching a transport error inside release logic wraps it (`ActivationError` caused-by `TransportError`) so the journal records *what the system was doing*, not just what broke. Never catch-and-swallow; never catch-log-and-continue on the critical path (01 §8.3 — no silent degradation).
- **Error messages address the operator, not the developer.** "Cannot activate: fencing token 7 is stale (current: 8). Another deployment took over this environment — see `udt releases staging`." Include: what failed, why, what to do. Stack traces go to `--verbose`/logs, never default output.
- **Cleanup is `finally`-shaped and crash-honest.** Anything acquired (lock, connection, staged dir) is released in a finally path *and* has a journal-based recovery story for SIGKILL, where finally never runs (T-CRASH-01). If you can't answer "what happens on kill -9 here," the code isn't done.

## 3. Naming

Extends 08 §4 (which is normative). Additions reviewers watch for:

- **Functions that decide are named as questions or verdicts** (`canActivate`, `boundaryCrossed`); functions that do are imperative verbs (`activateRelease`); functions that build are `plan*`/`compute*` and must be pure.
- **No manager/util/helper/common modules.** A file that can't be named with domain vocabulary is a design smell; `utils.ts` is where invariants go to hide. Small generic helpers live next to their single caller until a second caller exists.
- **Booleans read as assertions** (`isSealed`, `hasBoundary`, `allowMigrations`), never negated names (`notReady` — double negatives in call sites cause real bugs).
- **Suffix by domain kind:** `*Error` (thrown), `*Event` (past-tense fact), `*Policy` (config-derived decision rules), `*Strategy` (pluggable behavior), `*Report` (immutable evidence).

## 4. Logging

- **There is no logger; there is the Reporter.** All output flows through `report/` — human renderer, `--json` event stream, and log file share one source of records. `console.*` is lint-banned because it bypasses redaction (09 §4).
- **Log events, not sentences.** Code emits structured records (`{event: "release.activated", releaseId, token, durationMs}`); the human renderer turns them into prose. Grep-ability and the versioned JSON event contract (M12) both depend on this.
- **Redaction is structural, not disciplinary.** Resolved secrets exist only inside wrapper objects whose serialization is redacted; the Reporter additionally scrubs known values from any captured stream (T-SEC-02). Rule for authors: you never log a secret because you never *have* a secret as a plain string.
- **Levels have meanings:** `error` = this run failed or will; `warn` = degraded but proceeding (integrations only — never critical path); `info` = state changes an operator cares about (default TTY); `debug` = step-level detail (`--verbose`); `trace` = wire-level (never on by default; still redacted).
- **Every record carries correlation context** (deploymentId, phase, step) — injected by the pipeline, not hand-passed. An event you can't trace to a deployment is a bug in the emitter.

## 5. Async

- **Every promise is awaited, returned, or explicitly justified** — `no-floating-promises` is CI law; a dropped promise in a deploy tool is a silently skipped step.
- **All I/O accepts an `AbortSignal`; every remote operation has a timeout** with a single defaults table (config-overridable), not scattered magic numbers. Ctrl-C must cancel cleanly from any phase: pre-activation cancel = AbortedClean (invariant 6); post-activation Ctrl-C is *ignored* during the swap-to-verify window with an explanatory message (the one place cancellation is more dangerous than continuing).
- **Concurrency is explicit and bounded.** Sequential `await` is the default (the pipeline is linear by design, ADR-011); parallelism (checksum computation, future multi-host fan-out) uses a bounded pool with a named limit. Unbounded `Promise.all` over user-sized inputs (file lists!) is a review blocker.
- **No `async` constructors, no fire-and-forget "background" work.** Everything completes or is journaled as incomplete — invariant 10 (every Deployment terminates) starts at the function level.

## 6. Testing

Standards beyond 08 §10 (invariant-first, no-mock-SSH, flake policy):

- **Arrange with builders, not fixtures-by-copy-paste.** Test data comes from domain builders (`aSealedArtifact({dirty: true})`) so adding a manifest field doesn't touch 200 tests.
- **Assert on public evidence:** journal contents, exit codes, `--json` events, served bytes, remote tree state. Asserting on internal method calls couples tests to implementation and passes on real bugs — reviewers reject mock-verification tests on the critical path.
- **Property-based tests are the default for domain logic** (state machines, ledger replay, retention math, token monotonicity): generate event/operation sequences, assert invariants after every step. Example-based tests document behavior; property tests defend it.
- **Unit tests: zero I/O, zero sleeps, injected clock.** A `setTimeout` in a unit test means the design lacks a clock seam — fix the design.
- **Name the invariant, cite the matrix.** Tests implementing a 05-TEST-MATRIX row carry its ID (`// T-LOCK-02`) so coverage of the matrix is greppable.
- **Every test cleans up even on failure** (containers are shared; a failed test that leaves remote state poisons the next). Fixture reset helpers, not manual teardown per test.

## 7. Dependency Injection

- **Constructor/parameter injection of capabilities; no DI framework, no container, no decorators.** The composition root is one file in `cli/` that wires real implementations; tests wire fakes. A DI library is indirection we'd have to audit (09 §11) to solve a problem a 100-line factory doesn't have.
- **Inject capabilities, not the world:** a function needing the time takes a `Clock`; needing file bytes takes a `FileReader` — not a grab-bag `Context` with twelve powers. Narrow capabilities make the effect-scope rules (T-PIPE-03) reviewable: a pre-activation step that doesn't *receive* a live-effect capability structurally can't misuse one. This is the security model expressed as parameter lists.
- **Ambient authority is banned in domain/pipeline:** no `process.env`, no direct `fs`, no `Date.now()` (lint-enforced, 09 §4). Services may use Node APIs directly *behind* their interface.
- **Fakes over mocks:** hand-written in-memory implementations (InMemoryJournal, FakeClock, ScriptedTransport for unit-level pipeline tests) that honor the real contract, shared in `test/`, tested against the same contract suite as the real thing where feasible.

## 8. Module Communication

- **Downward: interface calls. Upward: return values + domain events. Sideways: never.** (08 §5–6 normative.) A service never imports a sibling service; coordination is the pipeline's job. If two services "need" to talk, that conversation is a pipeline step or a domain event — making it visible in plans and journals.
- **Data crossing boundaries is domain types or DTOs — never live objects with methods,** never a transport session handed to a project type (the seam gate, M9), never callbacks that let a callee reach back into the caller's state.
- **Domain events are values, not signals.** Emitting = appending to the run's event list, which the pipeline hands to state/report. No EventEmitter buses, no subscribers with side effects the plan didn't show — event *handling* order is explicit pipeline code, or Invariant 5 (execution = plan) dies quietly.
- **Interfaces are defined by the consumer's need, not the provider's ability** — Transport's interface is what pipeline/release require, not everything ssh2 offers. This keeps the 2.0 SDK extraction (ADR-005) honest: the seam is already minimal.

## 9. Performance

- **The performance budget is user-perceived, and it's generous — spend complexity elsewhere.** Targets: CLI cold start < 300 ms (`udt --help` must feel instant; lazy-load heavy paths); plan/validate < 2 s; rollback < 10 s (MVP metric); transfer = dominated by bandwidth, so measure and *show* it (bytes, rate, ETA) rather than micro-optimizing around it.
- **Never trade correctness or auditability for speed.** No skipping checksums to go faster, no caching that can serve a stale plan, no parallel steps (ADR-011). The one sanctioned big win is architectural and already taken: shipping one compressed artifact (ADR-004).
- **Optimize only with a profile and a regression test.** Performance PRs carry before/after numbers from a realistic fixture (FX-WP's tens of thousands of files is the stress case) and add a budget assertion where one exists.
- **Memory: stream, don't buffer.** Artifacts and transfers are streamed end-to-end; loading a site into memory works in dev and dies on the 8 GB WordPress site. Any `readFile` of user-sized content is a review flag.

## 10. Review Checklist (the reviewer's script, in order)

**Safety story (blocking):**
1. What happens if the process is SIGKILLed during this change's code path? (Answer must exist; T-CRASH-01 mindset.)
2. Can this code run during/after activation? If yes — is every live effect fenced (token-checked) and journaled?
3. Any new expected failure: does it have a result type, exit-code mapping, and journal event? Any new thrown error: coded, with remediation?
4. Does any data cross the redaction boundary? New captured streams added to the canary sweep (T-SEC-01)?
5. New remote command construction: argv arrays only? Config values reach the command as arguments, never as shell text?

**Contract & model (blocking):**
6. Do schemas/, exit codes, CLI flags, or journal entries change? → `contract-change` label, second reviewer, changeset with correct bump.
7. New concepts named per the glossary (03 §0)? Or is the glossary updated in this PR?
8. Do the state machines in 03 §4 still describe reality? (If code added a transition the doc lacks, the doc is stale — fix in-PR.)

**Tests (blocking):**
9. Which invariant does each new test defend — and would the test fail if the bug were reintroduced? (Reviewer mentally reverts the fix.)
10. Test matrix rows cited where applicable; new invariants got new rows.
11. Zero I/O in unit tests; no retries/sleeps papering over flake.

**Craft (non-blocking, but say it):**
12. Illegal states representable? Branded IDs used? `as` outside a parser?
13. Naming from domain vocabulary; no utils-dumping.
14. Could this be less clever? (Philosophy #1 — the boring version wins ties.)

A PR answering all blocking items in its description gets reviewed same-day; making the
reviewer excavate the answers is the slow path. Reviewers: item 1 is first on purpose — if
the crash story is wrong, nothing else about the PR matters yet.
