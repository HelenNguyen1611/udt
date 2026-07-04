# Universal Delivery Toolkit — Repository Bootstrap

**Principle:** every tool below earns its place by protecting a contract from docs 03–08.
No tool exists "because everyone uses it." Business logic: none — this is scaffold only.

**Tool census and why each exists:**

| Tool | Protects | Would removing it hurt? |
|---|---|---|
| npm (not pnpm/yarn) | simplicity; single package (ADR-005) needs no workspace manager | adding one = one more thing contributors install, zero benefit |
| TypeScript strict | type-level invariants (dirty flags, tokens, states) | yes — half the domain model is encoded in types |
| ESLint (+ boundaries, restricted syntax) | import rules (08 §5), determinism discipline, error-code policy | yes — these are CI-enforced promises, not style |
| Prettier | zero style debate in reviews (08 §11: review safety, not style) | reviews degrade into nit threads |
| Vitest | the four-layer test pyramid with one runner | fragmenting runners fragments the safety net |
| Docker Compose | real-sshd integration doctrine (05: "no mocked SSH, ever") | tests would drift toward mocks |
| GitHub Actions (3-OS matrix) | cross-platform contract from M1 (roadmap) | Windows breaks silently, discovered at 1.0 |
| Husky + lint-staged + commitlint | fast local feedback; conventional commits feed changelog | CI becomes the first linter; commit history unusable |
| Changesets | human-authored changelogs; deliberate releases (08: humans own contracts) | semantic-release would auto-publish contract changes — exactly what we forbid |
| `.npmrc ignore-scripts` + lockfile audit + Renovate | supply chain (ADR-001 consequence, review X1) | a postinstall script away from credential theft |

---

## 1. Repository Structure (bootstrap state — MVP dirs only, in line with 08 §2)

```
udt/
├── .github/
│   ├── workflows/ci.yml
│   ├── workflows/release.yml
│   ├── CODEOWNERS
│   └── renovate.json
├── .husky/                     # pre-commit, commit-msg
├── docs/adr/                   # 0001-node-typescript.md … 0015-deploy-from-anywhere.md
├── schemas/
│   ├── config.v1.schema.json   # forever-contract #1 (stub, versioned from day one)
│   ├── journal-entry.v1.schema.json  # forever-contract #2
│   └── json-event.v1.schema.json     # forever-contract #3 envelope
├── src/
│   ├── cli/  config/  domain/  pipeline/  artifact/
│   ├── transport/  release/  state/  report/
│   └── project-types/static/
├── test/
│   ├── unit/  integration/  e2e/  chaos/
│   └── fixtures/
│       ├── sshd/Dockerfile           # FX-SSHD
│       ├── sshd-nosym/Dockerfile     # FX-SSHD-NOSYM
│       ├── sshd-keyswap/Dockerfile   # FX-SSHD-KEYSWAP
│       └── static-site/              # FX-STATIC
├── docker-compose.test.yml
├── package.json  tsconfig.json  tsconfig.build.json
├── eslint.config.js  .prettierrc.json  vitest.config.ts
├── .npmrc  .nvmrc  .editorconfig  .gitignore
└── README.md  CONTRIBUTING.md  SECURITY.md
```

`verify/` and `lock/` directories appear at M6/M7, not empty at bootstrap — empty dirs invite
premature code.

## 2. package.json

```jsonc
{
  "name": "udt",
  "version": "0.0.0",
  "description": "Universal Delivery Toolkit — safe, artifact-first deployments over SSH",
  "type": "module",
  "bin": { "udt": "./dist/cli/main.js" },
  "engines": { "node": ">=20.0.0" },          // ADR-001; enforced, not suggested
  "files": ["dist", "schemas"],                // ship nothing else — smaller attack surface
  "scripts": {
    "build": "tsc -p tsconfig.build.json",
    "typecheck": "tsc --noEmit",
    "lint": "eslint . && prettier --check .",
    "test": "vitest run --project unit",
    "test:integration": "docker compose -f docker-compose.test.yml up -d --wait && vitest run --project integration",
    "test:e2e": "docker compose -f docker-compose.test.yml up -d --wait && vitest run --project e2e",
    "test:chaos": "vitest run --project chaos",
    "test:all": "npm run test && npm run test:integration && npm run test:e2e",
    "fixtures:down": "docker compose -f docker-compose.test.yml down -v",
    "contracts:check": "node scripts/check-contract-diff.mjs",   // fails if schemas/ changed without label
    "release": "changeset publish"
  },
  "dependencies": {
    "ajv": "…",           // JSON Schema validation — config is the product's UI (ADR-012)
    "commander": "…",     // CLI surface; boring, ubiquitous, zero deps
    "ssh2": "…",          // pure-JS SSH — no native binaries (ADR-001/004)
    "tar-stream": "…",    // artifact packing with full control over determinism (T-ART-04)
    "yaml": "…",          // strict-mode YAML parsing (ADR-012 footgun mitigation)
    "picocolors": "…"     // TTY color, 3 kB, zero deps — chalk is unjustifiable
  },
  "devDependencies": {
    "typescript": "…", "vitest": "…", "@vitest/coverage-v8": "…",
    "eslint": "…", "typescript-eslint": "…", "eslint-plugin-boundaries": "…",
    "prettier": "…", "husky": "…", "lint-staged": "…",
    "@commitlint/cli": "…", "@commitlint/config-conventional": "…",
    "@changesets/cli": "…", "lockfile-lint": "…", "tsx": "…"
  }
}
```

**Why only six runtime dependencies:** every runtime dep executes with the operator's SSH
credentials (review X1). The budget from 08 §5 ("countable on two hands") starts at six and
each addition is a PR-level justification. Notably absent: no HTTP client (Node fetch is
built in), no logging framework (report/ writes NDJSON itself — a logging lib is 90% features
we must *disable* to guarantee redaction), no ORM/state lib (the journal is append-only file
writes), no zod (ajv covers schemas we must publish anyway — one validation vocabulary).

## 3. tsconfig.json

```jsonc
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",                     // real ESM, matches "type": "module"
    "moduleResolution": "NodeNext",
    "strict": true,
    "noUncheckedIndexedAccess": true,         // journal/manifest reads are index-heavy; undefined must surface
    "exactOptionalPropertyTypes": true,       // config overlays: "absent" ≠ "explicitly undefined"
    "noImplicitOverride": true,
    "noFallthroughCasesInSwitch": true,       // state machines are switches; fallthrough = state bug
    "noPropertyAccessFromIndexSignature": true,
    "isolatedModules": true,
    "verbatimModuleSyntax": true,
    "forceConsistentCasingInFileNames": true, // macOS devs, Linux CI — casing bugs die here
    "lib": ["ES2022"],                        // no "dom" — a CLI importing DOM types is a smell
    "outDir": "dist",
    "declaration": true,
    "sourceMap": true
  },
  "include": ["src", "test"]
}
```

`tsconfig.build.json` extends it with `"include": ["src"]` and excludes tests from the
published build. **Why the exotic flags:** each one converts a class of runtime deploy bug
into a compile error — `noUncheckedIndexedAccess` alone would have prevented most
"journal entry missing field" bugs before they exist.

## 4. ESLint — eslint.config.js (flat config; rules ARE the architecture)

```js
// Sketch: full file is this shape. Three rule groups, in order of importance.
export default [
  // ── Group 1: MODULE BOUNDARIES (08 §5, ADR-005) — the reason ESLint is here
  {
    plugins: { boundaries },
    settings: {
      "boundaries/elements": [
        { type: "cli",     pattern: "src/cli/**" },
        { type: "domain",  pattern: "src/domain/**" },
        { type: "pipeline",pattern: "src/pipeline/**" },
        { type: "service", pattern: "src/(config|artifact|transport|release|state|report)/**" },
        { type: "ptype",   pattern: "src/project-types/**" }
      ]
    },
    rules: {
      "boundaries/element-types": ["error", { default: "disallow", rules: [
        { from: "cli",      allow: ["pipeline", "service"] },          // config+report only; enforced tighter via entry review
        { from: "pipeline", allow: ["domain", "service", "ptype"] },
        { from: "service",  allow: ["domain"] },
        { from: "ptype",    allow: ["domain"] },                        // NEVER transport (08 §6)
        { from: "domain",   allow: [] }                                 // domain imports nothing
      ]}]
    }
  },
  // ── Group 2: DETERMINISM + SAFETY DISCIPLINE (ADR-006, 08 §3)
  {
    files: ["src/domain/**", "src/pipeline/**"],
    rules: {
      "no-restricted-syntax": ["error",
        { selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']",
          message: "Inject the clock (determinism: ADR-006, replay tests)" },
        { selector: "CallExpression[callee.object.name='Math'][callee.property.name='random']",
          message: "Inject randomness or don't use it" },
        { selector: "MemberExpression[object.name='process'][property.name='env']",
          message: "Env reads only at the config boundary" },
        { selector: "ThrowStatement > NewExpression[callee.name='Error']",
          message: "Throw a coded UdtError subclass (08 §3)" }
      ],
      "no-restricted-imports": ["error", { patterns: [
        { group: ["node:*"], message: "domain/ and pipeline planning are I/O-free" }
      ]}]
    }
  },
  // ── Group 3: TYPE HYGIENE (typescript-eslint strict-type-checked preset, plus:)
  {
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-floating-promises": "error",   // a dropped promise in a deploy tool = silent skipped step
      "@typescript-eslint/switch-exhaustiveness-check": "error", // state machines must handle every state
      "no-console": "error"                                  // all output goes through report/ (redaction!)
    }
  }
];
```

**Why `boundaries` over convention:** 08 §5 says violations are "CI failures, not review
comments" — this is that sentence, executable. **Why `no-console` is safety, not style:**
`console.log` bypasses the redaction layer; one stray debug line can leak a secret past
T-SEC-01's guarantees in production even if tests pass.

## 5. Prettier — .prettierrc.json

```json
{ "printWidth": 100, "singleQuote": true, "trailingComma": "all" }
```

Deliberately near-default and never discussed again. Prettier exists so that 100% of review
attention goes to the safety story (08 §11). `.editorconfig` mirrors it for non-JS files.

## 6. Vitest — vitest.config.ts

```ts
// Sketch — four projects, one runner, shared setup.
export default defineConfig({
  test: {
    projects: [
      { name: "unit",        include: ["test/unit/**/*.test.ts"],
        environment: "node", testTimeout: 2_000 },            // unit tests that need >2s aren't unit tests
      { name: "integration", include: ["test/integration/**/*.test.ts"],
        testTimeout: 60_000, retry: 0 },                       // retry:0 — flake is fixed, not hidden (08 §10)
      { name: "e2e",         include: ["test/e2e/**/*.test.ts"], testTimeout: 300_000, retry: 0 },
      { name: "chaos",       include: ["test/chaos/**/*.test.ts"], testTimeout: 600_000, retry: 0 }
    ],
    coverage: {
      provider: "v8",
      thresholds: { "src/domain/**": { statements: 100, branches: 100 } }  // invariants live here; 100% or it's untested law
      // no global threshold: coverage % on cli/ is vanity; coverage on domain/ is duty
    }
  }
});
```

**Why Vitest over Jest/node:test:** one runner across all four layers (unit property tests to
chaos harness), first-class TS/ESM without transform config, and `projects` maps 1:1 onto the
pyramid in 08 §10. **Why `retry: 0` everywhere:** a retried-green safety test is a red test
with better marketing.

## 7. docker-compose.test.yml (the FX-* fixtures from 05)

```yaml
# Sketch — services map 1:1 to the 05-TEST-MATRIX fixture inventory.
services:
  fx-sshd:                      # FX-SSHD — baseline target
    build: test/fixtures/sshd
    ports: ["2201:22"]
    healthcheck: { test: ["CMD", "nc", "-z", "localhost", "22"], interval: 2s, retries: 15 }
  fx-sshd-nosym:                # FX-SSHD-NOSYM — symlink-refusing filesystem on deploy path
    build: test/fixtures/sshd-nosym
    ports: ["2202:22"]
  fx-sshd-keyswap:              # FX-SSHD-KEYSWAP — host key swappable at runtime (T-SSH-02)
    build: test/fixtures/sshd-keyswap
    ports: ["2203:22"]
    volumes: [ "keyswap-keys:/etc/ssh/mutable" ]
# FX-LARAVEL / FX-NODE / FX-WP join at M9–M11 — same file, same pattern.
volumes: { keyswap-keys: {} }
```

**Why containers and not mocks:** doctrine #2 of the test matrix. The tool's failure modes
live in sshd behavior, filesystem semantics, and host-key exchange — mocking those tests the
mock. `--wait` + healthchecks keep `npm run test:integration` a one-command experience.

## 8. GitHub Workflows

### ci.yml (sketch)

```yaml
name: ci
on: { push: { branches: [main] }, pull_request: {} }
jobs:
  lint:            # eslint + prettier + typecheck + lockfile-lint — fastest first
    runs-on: ubuntu-latest
    steps: [checkout, setup-node@20 (cache npm), npm ci, npm run lint, npm run typecheck,
            npx lockfile-lint --path package-lock.json --allowed-hosts npm --validate-https]
  unit:            # the 3-OS matrix — the M1 cross-platform promise
    strategy: { matrix: { os: [ubuntu-latest, macos-latest, windows-latest] } }
    runs-on: ${{ matrix.os }}
    steps: [checkout, setup-node@20, npm ci, npm test]
  artifact-repro:  # T-ART-01 as a CI gate: build FX-STATIC on all 3 OSes, compare ArtifactIds
    needs: unit    # (job uploads id as artifact; a fan-in step diffs them)
  integration-e2e: # linux-only (docker), runs integration then e2e against compose fixtures
    runs-on: ubuntu-latest
    steps: [checkout, setup-node@20, npm ci, npm run test:integration, npm run test:e2e]
  contracts:       # forever-contract guard: schemas/** diff ⇒ require 'contract-change' label
    if: github.event_name == 'pull_request'
    steps: [checkout, npm run contracts:check]
```

**Why `contracts` is a job and not a convention:** 08 §11 promises schema diffs are "flagged
automatically → second human reviewer." A convention would last until the first busy week.
**Why `artifact-repro` runs on every PR:** cross-OS reproducibility (the ADR-002 bet) decays
one innocent-looking PR at a time; it must be impossible to merge the PR that breaks it.

### release.yml (sketch)

```yaml
name: release
on: { push: { branches: [main] } }
jobs:
  release:
    permissions: { contents: write, id-token: write }   # id-token → npm provenance
    steps:
      - checkout / setup-node@20 with registry-url
      - npm ci && npm run build && npm run test         # never publish untested bits
      - uses: changesets/action@…                       # opens/updates a "Version Packages" PR;
        with: { publish: npm run release }              # publishes ONLY when a human merges that PR
        env: { NPM_TOKEN: secrets, NPM_CONFIG_PROVENANCE: true }
```

## 9. Commit Hooks (.husky/)

```
pre-commit  → npx lint-staged        # prettier --write + eslint --fix on staged files only
commit-msg  → npx commitlint --edit  # conventional commits (feat/fix/docs/test/refactor/chore)
```

**Why hooks when CI checks the same things:** feedback latency. A boundary violation caught
in 2 seconds locally is a fix; caught 8 minutes later in CI it's a context switch. **Why
lint-staged:** full-repo lint on every commit punishes small commits, and 08 §11 wants small
PRs built from small commits. Hooks are a convenience layer — CI remains the authority
(hooks can be skipped with `--no-verify`; CI cannot).

## 10. Release Automation (Changesets)

- Every user-visible PR includes a `.changeset/*.md` file: bump level (major/minor/patch) + human-written changelog entry. CI fails a `feat:`/`fix:` PR without one.
- Changesets bot maintains a rolling "Version Packages" PR; **a human merging that PR is the release act** — versioning, changelog, tag, npm publish with provenance.
- **Why not semantic-release:** it publishes on push, deriving semver from commit prefixes. Our semver is defined against three contracts (08 §11) that require human judgment — "does this journal field addition need major?" is not derivable from `feat:`. Changesets keeps automation for the mechanics and humans for the meaning — the ADR-006 philosophy applied to our own releases.
- Pre-1.0: minors may break, stated in README; the contract-freeze at M12 (roadmap) flips the policy to strict semver.

## 11. Dependency Policy (enforced, not aspirational)

1. **`.npmrc`:** `ignore-scripts=true` (kills postinstall attacks — the #1 npm compromise vector), `engine-strict=true`, `save-exact=true` (runtime deps pinned exactly; ranges are for libraries, we're an application).
2. **Budget:** runtime deps ≤ 10 (currently 6). Each addition needs the 08 §5 justification in the PR; the lint job counts them.
3. **Allowed characteristics:** pure-JS (no native/binary — ADR-001/004), no install scripts, no network at import time, maintained (release within 12 months) or trivially vendorable.
4. **Renovate** (`renovate.json`): weekly batched PRs, `minimumReleaseAge: 7 days` (a week's quarantine defeats most compromised-release windows), security advisories immediate, lockfile-only updates auto-merged after CI, everything else human-reviewed.
5. **lockfile-lint in CI:** registry pinned to npmjs over HTTPS — blocks lockfile-poisoning PRs that redirect a package to a hostile host.
6. **`npm audit` policy:** high/critical fail CI; moderate tracked with an issue + deadline. No blanket ignores — each exception names the advisory and expiry date.
7. **CODEOWNERS:** `schemas/`, `src/transport/`, `src/report/` (redaction), `.github/`, and this file require the maintainer's review — the contract and credential paths never merge on one approval.

---

## Bootstrap Definition of Done

`git clone` → `nvm use` → `npm ci` → `npm run lint && npm test` green in under two minutes
with zero business logic in the repo; `npm run test:integration` starts fixtures and runs a
placeholder connectivity test against FX-SSHD; CI green on all three OSes; a PR touching
`schemas/` without the label is red. That state is Roadmap M1's starting line.
