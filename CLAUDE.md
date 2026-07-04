# Universal Delivery Toolkit (UDT)

Safe, artifact-first deployments over SSH. Node.js ≥ 20, TypeScript strict, cross-platform.
Deterministic runtime — no AI at runtime, ever (ADR-006).

## Status

**Pre-implementation.** No `src/` code exists yet. Bootstrap (doc 09) is partially done;
M1 (walking skeleton) has not started. Update this section as milestones complete.

## Documentation Index & Reading Order

Canonical order for onboarding: **03 → 06 → 08 → 10 → 05**, then 04/07 for planning context.

| Doc | Purpose |
|-----|---------|
| [03-DOMAIN-MODEL.md](docs/03-DOMAIN-MODEL.md) | **The law.** Entities, invariants, glossary (§0) |
| [06-ARCHITECTURE-DECISIONS.md](docs/06-ARCHITECTURE-DECISIONS.md) | ADR-001…015 — treat as precedent |
| [08-DEVELOPER-GUIDE.md](docs/08-DEVELOPER-GUIDE.md) | Folder structure, import rules, conventions |
| [10-CODING-STANDARDS.md](docs/10-CODING-STANDARDS.md) | Patterns reviewers enforce; §10 = review checklist |
| [05-TEST-MATRIX.md](docs/05-TEST-MATRIX.md) | Safety tests; every invariant has a row |
| [04-IMPLEMENTATION-ROADMAP.md](docs/04-IMPLEMENTATION-ROADMAP.md) | Milestones M1–M12 |
| [07-MVP-SCOPE.md](docs/07-MVP-SCOPE.md) | MVP = M1–M5 boundaries |
| [09-REPOSITORY-BOOTSTRAP.md](docs/09-REPOSITORY-BOOTSTRAP.md) | Tooling, CI, dependency policy |
| [11-PROMPTS.md](docs/11-PROMPTS.md) | Structured prompts for AI-assisted work |
| [02-DESIGN-REVIEW.md](docs/02-DESIGN-REVIEW.md) | Why v2 looks like this (rationale) |
| [01-ARCHITECTURE.md](docs/01-ARCHITECTURE.md) | **⚠ Superseded v1.** Historical only — doc 02 replaced its monorepo/SDK/rsync design. Do not implement from it. |

## Project Philosophy

Five rules that outrank any other convention:

1. **We ship a safety tool. Boring is a feature.** Prefer the obvious implementation over the clever one.
2. **The domain model is law.** If code and `03-DOMAIN-MODEL` disagree, the code is wrong. Change the doc first.
3. **Invariants are tests, not comments.** A new invariant lands with its test (`05-TEST-MATRIX` row) or it doesn't land.
4. **Speak the ubiquitous language everywhere** — code, tests, commits, errors. See glossary in `03-DOMAIN-MODEL` §0.
5. **AI writes code here; humans own contracts.** Runtime never depends on AI (ADR-006).

## Ubiquitous Language

The glossary in **03-DOMAIN-MODEL §0** is the allowlist. Key terms:

- An **Artifact** is *built* and *sealed* (content-hash identity).
- A **Release** is *staged* and *activated* (a place, not a thing).
- A **Deployment** is the *process* that builds, stages, and activates for one Environment.
- **Active** means exactly one Release per Environment serves traffic.

Extend the glossary in the doc before introducing new domain terms in code.

## Human-Owned — Propose, Never Change

Claude Code must NOT modify these without explicit human approval in the current session:

- **`schemas/`, exit codes, journal formats** (the three forever-contracts). If a task
  requires changing one, output a *proposal section*, not a diff.
- **Accepted ADRs** — immutable. Superseding a decision = a *new* ADR, proposed to a human.
- **The glossary** (03 §0) — propose the term first, wait, then use it.
- **Runtime dependencies** — budget ≤ 10, pure-JS only, no install scripts (09 §11).
  Adding one requires the justification from 08 §5 and human sign-off.

## Scope Guard

- MVP = **M1–M5 only** (doc 07). Work only the current milestone from doc 04.
- Features from later milestones are **refused, not partially built** — e.g. `protected: true`
  before M8 fails with "not yet supported", it is never silently accepted or half-implemented.
- No speculative abstractions: interfaces are extracted after the third consumer (ADR-005),
  never before the first.

## Module Boundaries

```
cli → pipeline, config, report
pipeline → domain, service modules
service modules → domain
domain → (nothing inside src/)
```

See `08-DEVELOPER-GUIDE` §5–6 for the full import rules. Violations are CI failures.

## Implementation Workflow (every non-trivial task)

1. Read the relevant docs (03, the touched ADRs, 08, 10, and the 05 rows at stake).
2. **Present a short plan** — files touched, new types, invariants at stake, the kill -9
   story — and **WAIT for approval** (11-PROMPTS P1 wait-gate).
3. Tests first; cite matrix IDs in test comments (`// T-ART-02`). No mocked SSH, ever.
4. Implement; then self-review against `10-CODING-STANDARDS` §10 blocking checklist.
5. Docs update in the same change — "docs later" is a rejected state (08 §11).
