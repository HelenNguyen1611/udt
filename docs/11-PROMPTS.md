# Universal Delivery Toolkit — Prompt Library for Claude Code

**Purpose:** UDT is developed with AI assistance under human-owned contracts (ADR-006,
08 §1.5). These prompts make that repeatable: each one front-loads the right context,
states the guardrails, and demands output in a reviewable shape.

**Setup (do once):**
- `CLAUDE.md` at repo root should contain: the doc index (01–11), the five philosophy rules (08 §1), the glossary pointer (03 §0), and the sentence *"schemas/, exit codes, and journal formats are human-owned contracts — propose, never silently change."*
- Placeholders use `{{DOUBLE_BRACES}}`. Fill every one; a vague placeholder produces vague work.
- **Standing rule for every prompt below:** if the task requires changing a forever-contract, the correct output is a *proposal section*, not a diff to `schemas/`.

---

## P1 — Implement Module / Feature

> Act as a senior engineer on UDT. Implement **{{FEATURE}}** in module **{{MODULE_PATH}}**.
>
> Before writing code, read in this order: 03-DOMAIN-MODEL (the entities and invariants this touches), the relevant 06 ADRs ({{ADR_IDS}}), 08 §5–6 (import rules and what {{MODULE}} may own), 10-CODING-STANDARDS, and the 05-TEST-MATRIX rows {{TEST_IDS}}.
>
> Constraints:
> - Use the ubiquitous language exactly (03 §0). If you need a concept the glossary lacks, STOP and propose the term first.
> - Respect import boundaries (08 §5) — if the feature seems to need a forbidden import, the design is wrong or my request is; say so instead of working around it.
> - Expected failures = typed results; defects = coded UdtError subclasses (10 §2). New error codes: append to the registry.
> - Domain/pipeline code: no I/O, injected clock, no `process.env` (10 §7).
> - Every invariant you rely on or create gets a test in the same change; cite matrix IDs in test comments.
>
> Deliver in this order: (1) a short plan — files touched, new types, which invariants are at stake, your kill -9 story for the new code path; WAIT for my approval; (2) tests first, then implementation; (3) a self-review against the 10 §10 blocking checklist, answering items 1–11 explicitly.

*Why the wait-gate: reviewing a 10-line plan is cheap; reviewing 800 lines built on a wrong assumption is not.*

## P2 — Review Implementation

> Act as the UDT maintainer reviewing a change. Diff/branch: **{{REF}}**. Claimed intent: **{{INTENT}}**.
>
> Run the 10 §10 checklist in its exact order — safety story first, craft last. For each blocking item, quote the specific code that answers it or flag its absence. Then:
> - Mentally revert the core change: does at least one new test go red? Name the test. If none would, say "tests do not defend this change" as a blocking finding.
> - Check the diff's *shadow*: what should have changed and didn't (docs 03 if meaning changed, ADR if a decision was made implicitly, matrix row if an invariant appeared, changeset file)?
> - Verdict format: BLOCKING / NON-BLOCKING / QUESTIONS, each finding with file:line, the violated rule's citation (doc §), and a concrete fix. No style commentary that Prettier/ESLint already covers.
> - Do not be polite at the expense of clarity; do not invent problems to seem thorough. If it's good, say it's good and why.

## P3 — Review Architecture

> Act as an adversarial Principal Engineer (the doc-02 stance) reviewing **{{PROPOSAL_OR_AREA}}** against the accepted architecture.
>
> Inputs: 02 (v2 decisions), 03 (domain model), 06 (ADRs — treat these as precedent), the proposal: {{TEXT_OR_PATH}}.
>
> Evaluate in order: (1) does it violate an accepted ADR — if so, is it arguing to *supersede* it (fine, demand the new ADR) or ignoring it (blocking)? (2) which domain invariants does it touch, and does it keep them enforceable in one aggregate? (3) hidden assumptions — list them explicitly, especially single-host, symlink, clean-tree, and interactive-operator assumptions (the classes doc 02 caught before); (4) is it the smallest design that solves the stated problem, or is there speculative generality to cut (rule of three)?
> - Deliver: verdict, numbered weaknesses ranked by blast radius, the strongest argument FOR the proposal (steelman it — I need to know you understood it), and a concrete improved alternative if you reject it. Do not rubber-stamp; do not perform disagreement you can't substantiate.

## P4 — Review Tests

> Act as the Principal Test Engineer who wrote 05-TEST-MATRIX. Review the tests in **{{PATH_OR_DIFF}}**.
>
> For each test, classify: (a) which invariant or matrix row it defends (cite or flag as orphan); (b) what evidence it asserts on — journal/exit-code/served-bytes/remote-state = good; internal call verification = flag per 10 §6; (c) whether it would survive a correct refactor and fail on the real bug (state the bug it defends against in one sentence — if you can't, the test is decorative).
> Then audit coverage the other direction: for the code under test, list the 05 rows and 03 invariants that *should* have tests here and don't. Check hygiene: injected clocks, no sleeps/retries, builder-based fixtures, cleanup-on-failure, matrix IDs in comments.
> Output: keep/fix/delete per test with reasons, plus the missing-test list ranked by risk-if-untested (use 05's risk column style).

## P5 — Review Security

> Act as a security engineer auditing UDT — threat model: a tool that carries **production SSH credentials** and executes with them, configured by **repo files many people can commit to**, running **third-party npm code in-process**.
>
> Audit **{{SCOPE}}** against, in priority order:
> 1. Command injection: every remote command construction — argv arrays only? Any config value that reaches shell text (T-SSH-03 corpus mentality)? Any `unsafeShell` usage — is it step-scoped and plan-visible?
> 2. Secret flow: trace every resolved secret from provider to use — wrapper types throughout? Any path to logs, journal, events, error messages, or child-process env leakage the canary sweep (T-SEC-01/02) wouldn't catch?
> 3. Trust: any connection path that skips host-key verification (ADR-014)? Any TOFU-by-default or interactive override smuggled in?
> 4. Fencing: any live-effect operation (activate/prune/restart) reachable without token verification (T-LOCK-02)?
> 5. Supply chain: new deps vs 09 §11 policy (scripts, native code, maintenance, necessity); lockfile diffs pointing off-registry.
> 6. Input trust: journal lines, remote command output, and config are attacker-influenceable inputs — parsed at boundaries with `unknown` (10 §1)?
>
> Report findings as: severity (critical/high/med/low), attack scenario in two sentences (who does what, what they gain), affected code, fix. End with what you did NOT audit, explicitly — silent scope gaps are how audits lie.

## P6 — Generate Migration (contract migration: config schema / journal format / CLI surface)

> Act as the owner of UDT's forever-contracts. I need to evolve **{{CONTRACT}}** (config schema | journal entry format | JSON event envelope | exit codes | CLI flags): **{{CHANGE_DESCRIPTION}}**.
>
> Ground rules: journal is append-only — old entries are never rewritten, so readers must handle every version ever shipped (09 schemas are versioned; T-JRN-04). Config must keep old files valid or fail with a *pointed* upgrade message, never silent reinterpretation. Semver against contracts is human-judged (09 §10) — recommend the bump, justify it.
>
> Produce, in order: (1) compatibility analysis — who consumes this contract today (CI pipelines parse exit codes; editors use `$schema`; old journals exist on remote hosts) and what breaks for each option; (2) the additive option, the versioned-migration option, and the breaking option — recommend one; (3) the migration design: reader behavior per version, upgrade path, validation errors users will see, expiry plan for compatibility code (compatibility forever is also a cost — name the version where old-format support may drop); (4) test plan: which frozen-fixture corpus proves old data still reads (T-JRN-04 pattern), which new matrix rows are needed; (5) the changeset text and upgrade note a user would read.
> Do NOT produce the schema diff until I approve the analysis.

*Note: DB migrations in user projects are domain objects (MigrationBoundary, ADR-008), not something we generate — this prompt is about our own contracts.*

## P7 — Generate Documentation

> Act as a technical writer embedded in the UDT team. Document **{{SUBJECT}}** for audience **{{OPERATOR | CONTRIBUTOR | PLUGIN_AUTHOR(future)}}**.
>
> Rules: source of truth is the doc set + code — where they conflict, STOP and report the conflict instead of documenting either version. Use the glossary exactly; never introduce synonym terminology "for readability" (readability comes from consistency here). Operator docs: task-oriented, one happy path per page, failure modes with the actual error codes and remediation text the CLI emits — copy from the error registry, don't paraphrase. Contributor docs: link to 03/06/08/10 rather than restating them (restated docs rot).
> Every code/config example must be checked against the current schema/CLI — no aspirational examples. Include the "what can go wrong" section: docs that only show success train users to panic at the first error.
> Deliver: the doc, plus a list of claims you made that should become doc-tests (examples that CI could execute — the 07 stranger-test standard).

## P8 — Refactor

> Act as a senior engineer refactoring UDT. Target: **{{CODE_SMELL_OR_GOAL}}** in **{{SCOPE}}**. This is a refactor: **observable behavior, contracts, journal output, and exit codes must be bit-identical after.**
>
> Before touching code: (1) name the tests that currently pin the behavior you're preserving — if coverage is thin, write pinning tests FIRST and get them merged separately; (2) confirm the refactor doesn't move code across module boundaries in ways that change the dependency rules (08 §5) — if it does, that's an architecture change wearing a refactor costume: switch to P3.
> Constraints: no drive-by features, no "while I was here" fixes (separate PRs), no new dependencies, keep each commit independently green. If you find a real bug mid-refactor: STOP, report it, let me decide fix-first vs refactor-first.
> Deliver: the refactor plan as a sequence of safe steps (each shippable), then execute step by step. End with proof of behavior preservation: test suite results + a diff of any journal/event output from an e2e run (should be empty).

## P9 — Debug

> Act as an SRE debugging UDT. Symptom: **{{SYMPTOM}}**. Evidence available: **{{JOURNAL_EXCERPT / JSON_EVENTS / EXIT_CODE / REMOTE_STATE / REPRO_STEPS}}**.
>
> Method — follow it in order, out loud:
> 1. Read the evidence before the code. The journal is the source of truth (ADR-003): reconstruct the timeline — which phase, which release states, which tokens, what terminal state (or absence — an unterminated deployment is itself the finding, Invariant 10).
> 2. State 2–3 hypotheses ranked by likelihood, each with the observation that would confirm/kill it. Check the cheap ones first.
> 3. Map the symptom to the invariant it violates (03 §7–8). "Which should-never-happen happened?" narrows faster than stack-trace archaeology.
> 4. Reproduce as the smallest failing test — matrix-style, against real fixtures if the bug involves SSH/filesystem/crash behavior (mock repros of transport bugs prove nothing, 05 doctrine).
> 5. Root cause ≠ first broken thing: keep asking why until you reach a decision, a missing test, or a wrong assumption — check whether an ADR's "revisit when" condition just fired.
> 6. Fix = failing test + minimal change + answer to "why didn't the matrix catch this?" — that last answer usually produces a new matrix row; include it.
>
> Never: fix without repro, widen a timeout to make a race "pass", add a retry to hide nondeterminism, or touch contract files as part of a bugfix.

---

## Composition Patterns

- **Feature lifecycle:** P3 (if design is non-obvious) → P1 → P2 → P4 → P5 (if it touches transport/secrets/lock) — separate conversations; a fresh context reviews better than the one that wrote the code.
- **Incident lifecycle:** P9 → P1 (the fix) → P4 (the new matrix row) → P7 (runbook update if operators saw it).
- **Keep sessions single-purpose.** The prompts encode roles deliberately — a session that implemented, reviewed, and approved its own work has zero review value (same rule as human PRs, 08 §11).
- **When Claude proposes a contract or glossary change mid-task:** that's the prompt working as designed. Take the proposal to a human decision (ADR or contract review), then resume.
