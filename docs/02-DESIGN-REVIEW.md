# Design Review of ARCHITECTURE v1 — and Revised Architecture v2

Reviewer stance: Principal Engineer, adversarial. Verdict up front: **v1 is a competent
re-derivation of Capistrano/Deployer with a plugin veneer. Its two structural flaws are
(1) it deploys from developer laptops, and (2) it promises a plugin ecosystem before it has
a single proven consumer. Several "cross-platform" and "atomic" claims don't survive contact
with real hosts.**

---

## 1. Architectural Weaknesses

### W1. Laptop-as-build-server is the real architecture, and it's wrong
v1's pipeline builds on whatever machine runs `udt deploy`. That means production artifacts
depend on the developer's Node version, OS, local `.env`, and uncommitted files. Two people
deploying the same commit can ship different bytes. The journal records a commit hash, but the
commit hash does not identify what was deployed — the *artifact* does, and v1 has no artifact
identity that survives the run.

**Consequence:** rollback "to a release" is rollback to "whatever someone's laptop produced
that day." Reproducibility, auditability, and promote-to-prod are all impossible.

**Fix (the single biggest change in v2):** artifact-first design. `build` produces an
immutable, checksummed artifact (`.udt/artifacts/<name>-<gitsha>-<hash>.tar.zst` + manifest:
git SHA, dirty flag, toolchain versions, file checksums). `deploy` takes an *artifact*, not a
working tree. Same artifact is promoted staging → production. Deploying from a dirty tree to a
protected env is refused, not warned.

### W2. Plugin ecosystem before product — classic platform prematurity
v1 designs manifests, capability maps, SDK packages, and API versioning for an ecosystem of
zero plugins and zero users. Every symbol exposed to plugins today is a contract you must
support forever; you're signing those contracts before you know what plugins actually need.
The "rule of three" applies: extract an interface after the third concrete implementation,
not before the first.

**Fix:** v2 keeps the *conceptual* seams (project type, activation strategy, transport) but
ships all v1 "plugins" as in-repo modules behind internal interfaces. The public Plugin API
becomes real in v2.0, extracted from what the five internal project types actually needed.
This deletes the SDK package, manifest format, and version-negotiation machinery from v1
scope — roughly a third of the design — with no loss of user-facing capability.

### W3. The symlink-swap "atomicity" claim is oversold
- **PHP/Laravel + OPcache:** `realpath` caching means the old release's files keep executing
  after the swap until FPM reload — the exact half-deployed state v1 claims is impossible.
  Known failure mode of every Capistrano-style PHP deploy.
- **Node under PM2/systemd:** swapping `current` does nothing until the process restarts;
  the "atomic moment" is actually a restart window.
- **Windows/IIS targets, and some shared hosts:** symlinks unavailable or forbidden.

**Fix:** activation becomes a per-project-type *strategy* with an honest contract:
`symlink-swap` (+ mandatory FPM reload step for PHP), `restart-swap` (Node: swap then
rolling restart, health-gated), `dir-rename-swap`, and `in-place-sync` (guarded, last resort
for symlink-less shared hosting, with explicit "not atomic" warning in the plan output).
"Atomic" is claimed only where it's true.

### W4. rsync breaks the cross-platform promise on day one
Windows has no native rsync (WSL/cwRsync are not "works out of the box"). A stated
cross-platform requirement with rsync as the only v1 transport is a contradiction.

**Fix:** baseline transport is **tar-stream-over-SSH** (pure-JS `ssh2`): pack locally, stream,
unpack remotely — works everywhere Node works, and it's *faster* than rsync for the
artifact-first model (you're shipping one compressed blob, not diffing trees). rsync demotes
to an optional delta-optimization for huge trees when the binary exists.

## 2. Scalability Issues

- **S1. Single-host assumption is hidden everywhere.** `target.host` is scalar; ReleaseManager
  and Verifier assume one machine. Two web servers behind a load balancer — utterly common for
  the stated project types — breaks journal consistency and verify semantics. v2: `hosts: []`
  with serial rolling activation and per-host journal; multi-host *correctness* designed in
  now even if v1 ships single-host.
- **S2. No concurrency control at all.** Two engineers deploy simultaneously: interleaved
  releases, races on the `current` symlink, corrupted journal. This is a missing *module*, not
  a missing feature. v2 adds **LockManager**: remote lockfile with owner, PID, TTL, and
  `udt unlock --steal` with fencing token checked at activate-time.
- **S3. Remote journal as a single JSON file** = read-modify-write race, and grows unboundedly.
  v2: append-only NDJSON journal, one file per release for metadata, compaction in `finalize`.

## 3. Maintainability Problems

- **M1. Eight workspace packages at version 0** means every core change is a multi-package
  version-bump ceremony. Resolved by W2's fix: one published package (`udt`) until the plugin
  API stabilizes.
- **M2. `core` is a grab-bag** (config + pipeline + transport + releases + verify + state +
  reporting in one package). Fine as one *package*, but v2 enforces internal module boundaries
  with lint-enforced import rules, so later extraction is mechanical.
- **M3. No conformance suite.** When plugins do become public, "works with UDT" is undefined.
  v2 keeps a behavioral test suite (`e2e/` against Dockerized SSH hosts per framework) as the
  future conformance suite — it exists from day one because it's also just... the tests.

## 4. Security Risks

- **X1. Plugins execute in-process with the user's SSH agent.** v1 documents this and moves on
  — inadequate. A typosquatted `udt-plugin-*` package is a credential-stealing RCE. v2:
  in-repo plugins only (moot for v1); for v2.0 public plugins — explicit allowlist in config,
  integrity hashes in a `udt.lock`, no install-scripts policy, and first-party plugins signed.
  In-process third-party code is still the residual risk; say so loudly in docs.
- **X2. `${secret:NAME}` from "env vars or a secrets file"** invites `.env`-style plaintext
  sprawl. v2 defines a **SecretProvider interface** (env, OS keychain via keytar, exec-provider
  for `op`/`pass`/vault CLIs). Resolved values are wrapper objects whose `toString()` is
  redacted; the Reporter scrubs known values from all streams *and* child-process output.
- **X3. Remote command injection.** v1 never states how remote commands are built. Any string
  interpolation of config values into shell commands is an injection vector (config files come
  from repos; repos have many committers). v2: remote commands are argv arrays, shell-escaped
  centrally in Transport; raw shell strings require an explicit `unsafeShell: true` per step.
- **X4. Host key verification unstated.** First-connect TOFU vs strict checking must be
  explicit; silent `StrictHostKeyChecking=no` (what naive implementations do) enables MITM of
  your production credentials. v2: strict by default, `udt target trust` to pin.

## 5. Hidden Assumptions (surfaced)

1. Build happens where deploy happens (W1 — rejected in v2).
2. One host per environment (S1).
3. Remote host allows symlinks and long-running SSH sessions (W3).
4. rsync exists locally (W4).
5. Git is present and the tree is clean — v1 journals a commit hash it never verifies.
6. Disk on the target can hold `keepReleases × site size` — WP sites with vendored uploads
   can be tens of GB; v2's `shared/` handling plus artifact layout must be disk-budgeted in
   preflight, and `doctor` must check it (v1 said "disk space" without the release-count math).
7. The verify URL hits the host you just deployed (behind a CDN/LB it often doesn't —
   v2 verify supports `Host`-header direct-to-origin checks).
8. Deploys are interactive (v1 mentions `--json` but CI mode — non-TTY, no prompts, explicit
   confirmations via flags — is an afterthought; v2 makes CI a first-class mode with its own
   test coverage).

## 6. Missing Modules

| Module | Why it's not optional |
|---|---|
| **LockManager** | concurrent deploys corrupt state (S2) |
| **ArtifactStore** | identity + promotion + honest rollback (W1) |
| **SecretProvider layer** | X2 |
| **AuditLog** | "who deployed prod and with what" is a compliance question, not a nice-to-have; append-only, includes rejected/aborted attempts |
| **CI mode contract** | exit codes + JSON events + no-prompt guarantees, versioned |
| **Maintenance-mode primitive** | v1 mentions it inside `prepare` as an aside; it needs defined semantics per project type or it will be reimplemented five times |

## 7. Unnecessary Complexity (cut it)

- **SDK + manifest + API version negotiation** — deferred to v2.0 (W2).
- **Plugin-contributed CLI subcommands** (`udt wp …`) — YAGNI; scope creep toward wp-cli.
- **Playwright in the verify path** — heavy, flaky, slow; HTTP checks are core, Playwright is
  a post-2.0 optional plugin. A deploy tool's verify must be boring and fast.
- **Jira/Figma integrations in v1** — a webhook/exec hook (`onSuccess: ["./notify.sh"]`)
  covers 90% at 2% of the cost. Integrations become plugins when plugins become real.
- **Template scaffolding (`udt init` project templates)** — a delivery tool that also
  scaffolds projects is two products. `init` generates *config only* in v1.
- **DAG pipeline engine** — v1 already (correctly) chose linear phases; keep it that way and
  resist the DAG when someone asks for parallel steps. Parallelism across *hosts*, not steps.

---

## 8. Architecture v2 — Revised Design (delta from v1)

### Core model
**Two commands, two halves:** `udt build` → immutable artifact; `udt deploy <env> [--artifact <id>]`
→ ship an artifact. `deploy` with no artifact builds first, but *protected environments accept
only clean-tree artifacts, and support `--artifact` promotion from a prior staging deploy.*

```
BUILD  : resolve → validate → build → package ⇒ Artifact{id, gitSha, checksums, manifest}
DEPLOY : resolve → validate → preflight(+lock) → transfer → prepare
         → activate[strategy] → verify → finalize(+unlock)
ROLLBACK: re-activate prior on-disk release, or re-deploy any retained artifact by id
```

### Module changes vs v1
| v1 | v2 |
|---|---|
| Monorepo, 8+ packages, SDK | **Single published package**; internal modules with enforced boundaries; SDK deferred to v2.0 |
| Project types & targets as npm plugins | **In-repo strategies** behind internal interfaces (same seams, no public contract yet) |
| rsync transport | **tar-over-SSH baseline** (pure JS), rsync optional accelerator |
| Symlink swap, "atomic" | **Activation strategies** with per-strategy honesty (FPM reload, health-gated restart, in-place fallback) |
| Build inside deploy | **ArtifactStore** + promotion; deploys are artifact-addressed |
| — | **LockManager** (remote lock, TTL, fencing token) |
| — | **AuditLog** (append-only, includes aborted attempts) |
| Secrets = env/file refs | **SecretProvider interface** (env / keychain / exec), redaction as a tested guarantee |
| Remote commands unspecified | **argv-array command builder**, central escaping, `unsafeShell` opt-in |
| Single host | `hosts: []`, serial rolling activation, per-host journal |
| Playwright verify, Jira plugin | HTTP checks core; **exec/webhook hooks**; the rest post-2.0 |
| `udt init` scaffolds projects | `init` writes config only |

### Revised folder structure
```
udt/
├── src/
│   ├── cli/            # commands only, no logic
│   ├── config/         # loader, schema, secret providers
│   ├── pipeline/       # phases, hooks, plan/execute
│   ├── artifact/       # build, manifest, store, promotion
│   ├── transport/      # ssh2 session, tar stream, rsync accel, cmd builder
│   ├── release/        # layout, activation strategies, retention
│   ├── lock/           # LockManager
│   ├── verify/         # http checks
│   ├── state/          # journal (NDJSON), audit log
│   ├── report/         # logger, redaction, tty/json renderers
│   └── project-types/  # wordpress/ laravel/ react/ static/ node/  (future plugins)
├── schemas/
├── e2e/                # docker ssh targets per framework = future conformance suite
└── docs/adr/
```

### What deliberately stays from v1
Linear pipeline with hook points; YAML + JSON Schema config with `$schema`; phase-boundary
error semantics and typed error codes; code-only rollback doctrine with migration gates;
protected-env dry-run default; Doctor; the layering (CLI → app → domain → infra).

### Sequencing
1. **v0.x:** static + react project types, tar-over-SSH, symlink activation, lock, artifact
   store, rollback. Two project types is enough to prove the seams. Ship, use on real projects.
2. **v1.0:** laravel + wordpress + node strategies (these stress activation and shared-paths
   hardest — they *validate* the seams found in v0).
3. **v2.0:** extract the Plugin API from the five internal implementations; publish SDK;
   then integrations.

Building the plugin SDK first and frameworks second — v1's implicit order — is exactly
backwards.
