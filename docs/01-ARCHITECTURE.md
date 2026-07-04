# Universal Delivery Toolkit (UDT) — Architecture v1

**Status:** Draft for review
**Runtime:** Node.js ≥ 20 LTS, TypeScript. Cross-platform (macOS, Linux, Windows).
**Constraint:** No AI at runtime. AI is a development-time aid only (generating plugins, templates, tests).

---

## 1. Design Principles

1. **Thin kernel, fat plugins.** The core knows nothing about WordPress, React, or Laravel. It knows about *pipelines*, *artifacts*, *targets*, and *plugins*. Every project type and every deploy target is a plugin.
2. **Declarative config, imperative plugins.** Users describe *what* (project type, environments, targets). Plugins implement *how*.
3. **Safe by default, concretely defined:**
   - `deploy` without flags = dry-run plan for production environments.
   - Destructive actions require `--yes` (interactive) or `--confirm=<env>` (CI).
   - Atomic activation: users never see a half-deployed site.
   - Secrets never written to config files or logs.
4. **Deterministic and inspectable.** Every run produces a plan you can print before executing, and a journal after.
5. **Idempotent steps.** Re-running a failed deploy is always safe.

---

## 2. Overall Architecture

```
┌────────────────────────────────────────────────────────┐
│ CLI Frontend (commands, flags, TTY/CI output)          │
├────────────────────────────────────────────────────────┤
│ Application Layer                                      │
│  ConfigLoader · PluginHost · PipelineEngine · Doctor   │
├────────────────────────────────────────────────────────┤
│ Domain Services                                        │
│  ReleaseManager · Verifier · StateStore · Reporter     │
├────────────────────────────────────────────────────────┤
│ Infrastructure                                         │
│  Transport (SSH/rsync) · FS · ProcessRunner · Keychain │
├────────────────────────────────────────────────────────┤
│ Plugins (loaded at runtime)                            │
│  project-types: wordpress, laravel, react, static, node│
│  targets: ssh-rsync (v1) · integrations: jira, slack…  │
└────────────────────────────────────────────────────────┘
```

Data flows one direction: CLI → Config → Plan → Pipeline → Journal. Plugins contribute steps and strategies; they never call each other directly — they communicate through the pipeline context.

---

## 3. Modules, Responsibilities, and I/O

### 3.1 CLI Frontend
- **Responsibility:** Command parsing, help, interactive prompts, human/machine output modes (`--json`), exit codes.
- **Input:** argv, env vars, TTY state.
- **Output:** Invocation object `{command, flags, cwd}` passed to Application layer; rendered results to stdout/stderr; documented exit codes (0 ok, 1 user error, 2 config error, 3 pipeline failure, 4 verification failure, 5 rollback performed).
- **Commands (v1):** `init`, `doctor`, `plan`, `build`, `deploy`, `rollback`, `releases`, `logs`, `plugins`.

### 3.2 ConfigLoader
- **Responsibility:** Locate, parse, merge, and validate configuration; resolve secrets; produce a frozen, typed `ResolvedConfig`.
- **Input:** `udt.config.yaml` (+ `udt.<env>.yaml` overlays), env vars, secret providers, CLI flag overrides.
- **Output:** `ResolvedConfig` (validated against JSON Schema, all secrets as opaque handles) or a list of validation errors with file/line pointers.

### 3.3 PluginHost
- **Responsibility:** Discover, load, and version-check plugins; expose a stable Plugin API; register plugin capabilities (steps, activation strategies, health checks, config schema fragments).
- **Input:** `ResolvedConfig.plugins` (npm package names or local paths), Plugin API version.
- **Output:** `PluginRegistry` (capability map), or load errors (incompatible API version, missing peer).

### 3.4 PipelineEngine
- **Responsibility:** Assemble the ordered step list from core phases + plugin contributions; execute with dry-run support; enforce phase boundaries; emit events to Reporter and StateStore.
- **Input:** `ResolvedConfig`, `PluginRegistry`, target environment, mode (`plan` | `execute`).
- **Output:** `Plan` (ordered steps with predicted effects) in plan mode; `RunResult` (per-step status, timings, artifacts, journal ref) in execute mode.

### 3.5 Project-Type Plugins (wordpress, laravel, react, static, node)
- **Responsibility:** Detection (`is this a Laravel app?`), build steps (composer/npm/vite), packaging rules (include/exclude sets), framework-specific preflight (e.g., `.env` presence, `wp-config` sanity), post-activate hooks (cache clear, `artisan optimize`).
- **Input:** Project directory, `ResolvedConfig.project` section, pipeline context.
- **Output:** Step contributions to the pipeline; a `BuildManifest` (file list, checksums, framework metadata).

### 3.6 Transport (SSH/rsync executor)
- **Responsibility:** All remote I/O: connect, upload, run remote commands, manage remote paths. Single choke point for network access.
- **Input:** Target host config (host, user, auth handle, base path), transfer sets, remote command specs.
- **Output:** Transfer results (bytes, file counts, checksums), remote command results (code, stdout, stderr). Auth handles resolved via Keychain module, never as plaintext strings in memory longer than needed.

### 3.7 ReleaseManager
- **Responsibility:** Capistrano-style release layout on the target: `releases/<timestamp>/`, `shared/`, `current -> releases/X`. Atomic activation via symlink swap. Retention pruning.
- **Input:** Uploaded release path, shared-path mapping (e.g., WP `uploads/`, Laravel `storage/`), retention count.
- **Output:** Activation result, active-release pointer, pruned-release list.

### 3.8 Verifier
- **Responsibility:** Post-activation checks: HTTP health endpoints, status codes, content assertions; optional deep smoke tests via a Playwright plugin.
- **Input:** Verification spec from config (`checks:`), base URL per environment.
- **Output:** `VerificationReport` (pass/fail per check, evidence). Failure triggers rollback policy.

### 3.9 StateStore / Journal
- **Responsibility:** Local run history (`.udt/journal/`) and remote deployment journal (`<base>/.udt-journal.json`): who deployed what, when, from which commit, with which artifact checksum.
- **Input:** Pipeline events.
- **Output:** Append-only journal entries; answers for `udt releases`, `udt logs`.

### 3.10 Reporter / Logger
- **Responsibility:** Structured logging (JSON lines internally), human rendering, secret redaction (any resolved secret value is registered and scrubbed from every stream), progress UI.
- **Input:** Pipeline events, log records.
- **Output:** Console output, `--json` event stream, log files.

### 3.11 Doctor
- **Responsibility:** Preflight environment diagnosis: Node version, ssh/rsync availability, key permissions, target reachability, disk space (local and remote), config validity.
- **Input:** `ResolvedConfig`, host system.
- **Output:** Diagnosis report with remediation hints; non-zero exit if deploy-blocking.

### 3.12 Integrations (Jira, Slack, Figma — optional plugins)
- **Responsibility:** Lifecycle notifications and metadata enrichment (e.g., attach deployed ticket IDs from commit messages).
- **Input:** Pipeline events, integration credentials via secret handles.
- **Output:** External side effects; never deploy-blocking (failures downgrade to warnings).

---

## 4. Folder Structure (monorepo, pnpm workspaces)

```
udt/
├── packages/
│   ├── cli/                 # bin entry, command wiring only
│   ├── core/                # kernel: config, pipeline, plugin host, transport,
│   │                        # release manager, verifier, state, reporter
│   ├── sdk/                 # Plugin API types + test harness for plugin authors
│   └── plugins/
│       ├── project-wordpress/
│       ├── project-laravel/
│       ├── project-react/
│       ├── project-static/
│       ├── project-node/
│       ├── target-ssh-rsync/
│       └── integration-jira/
├── templates/               # project scaffolds used by `udt init`
├── schemas/                 # JSON Schemas for config + plugin manifests
├── docs/
│   ├── adr/                 # Architecture Decision Records
│   └── plugin-authoring.md
├── examples/                # example configs per project type
└── e2e/                     # end-to-end tests against Docker SSH targets
```

Per-project (consumer side):

```
my-site/
├── udt.config.yaml
├── udt.production.yaml      # optional overlay
└── .udt/                    # local journal + cache (gitignored)
```

---

## 5. Plugin System

- **Packaging:** npm packages named `udt-plugin-<name>`, or local paths (`./tools/my-plugin`) for project-specific plugins.
- **Manifest:** each plugin exports a manifest:
  ```
  { name, version, apiVersion: "1.x",
    capabilities: ["project-type" | "target" | "steps" | "integration"],
    configSchema: <JSON Schema fragment>,
    register(host) { ... } }
  ```
- **Capability registration:** during `register`, plugins may add pipeline steps to named hook points, activation strategies, health check types, and CLI subcommands (namespaced: `udt wp <cmd>`).
- **Versioning:** the SDK exposes `apiVersion`. The host refuses plugins compiled against an incompatible major version — fail at load, not mid-deploy.
- **Isolation & trust:** plugins run in-process (Node has no cheap sandbox). Mitigations: lockfile-pinned versions, `udt plugins verify` (checks integrity hashes), an official first-party plugin set, and documentation that third-party plugins execute with your SSH credentials.
- **Config fragments:** each plugin contributes a JSON Schema fragment; ConfigLoader composes them so unknown keys are still validated, with plugin-scoped namespaces.

---

## 6. Configuration Format

YAML validated by JSON Schema (editor autocomplete via `$schema`). JSON accepted as alternative.

```yaml
# udt.config.yaml
$schema: https://udt.dev/schema/v1.json
project:
  name: acme-site
  type: wordpress            # resolved to udt-plugin-project-wordpress
plugins:
  - udt-plugin-integration-jira
build:
  commands:                  # optional override of plugin defaults
    - npm ci && npm run build
environments:
  staging:
    target:
      kind: ssh-rsync
      host: staging.acme.com
      user: deploy
      path: /var/www/acme
      auth: { sshKey: "${secret:SSH_KEY_STAGING}" }
    url: https://staging.acme.com
  production:
    protected: true          # dry-run by default, needs --confirm=production
    target: { kind: ssh-rsync, host: acme.com, user: deploy, path: /var/www/acme }
    url: https://acme.com
shared:                      # persisted across releases
  - wp-content/uploads
  - .env
checks:
  - { http: "/", expect: 200 }
  - { http: "/wp-login.php", expect: 200 }
rollback:
  keepReleases: 5
  autoOnFailedVerify: true
```

Rules: secrets only via `${secret:NAME}` references (resolved from env vars, OS keychain, or a secrets file outside the repo). Any literal that matches a secret pattern fails validation.

---

## 7. Deployment Pipeline

Linear phases with named hook points (plugins attach steps to hooks):

```
resolve → validate → preflight → build → package → transfer
        → prepare → ACTIVATE → verify → finalize
```

| Phase | What happens | Failure consequence |
|---|---|---|
| resolve | config + plugins + env selection | nothing touched |
| validate | schema, secret resolution, plan printed | nothing touched |
| preflight | doctor checks local + remote (disk, perms, lock) | nothing touched |
| build | project-type build steps, local | local only |
| package | BuildManifest: file set + checksums | local only |
| transfer | upload to `releases/<ts>/` (never into live path) | dead directory on remote, auto-cleaned |
| prepare | link shared paths, warm caches, maintenance page opt-in | release not yet live |
| **activate** | atomic symlink swap | the only moment of user impact |
| verify | health checks against live URL | triggers rollback policy |
| finalize | prune old releases, journal, notifications | warnings only |

Everything before `activate` is consequence-free by construction. `udt plan` executes resolve→validate and prints the full step list with predicted remote effects.

---

## 8. Error Handling Strategy

1. **Typed error hierarchy:** `ConfigError`, `PluginError`, `TransportError`, `BuildError`, `ActivationError`, `VerificationError` — each with a stable code (`UDT-E-1203`), message, cause chain, and remediation hint.
2. **Phase-boundary semantics:** errors before `activate` abort cleanly with zero remote impact and clean up the partial release directory. Errors during/after `activate` invoke the rollback policy.
3. **No silent degradation on the critical path.** Integrations may degrade to warnings; build/transfer/activate steps may not.
4. **Idempotency + resume:** each step declares whether it is resumable; `udt deploy --resume` continues from the journal after transient failures (e.g., dropped SSH connection mid-transfer).
5. **Machine-readable failures:** `--json` mode emits the error object; exit codes are a documented contract for CI.
6. **Crash safety:** the remote journal is written before and after `activate`, so a killed process never leaves ambiguity about which release is live.

---

## 9. Rollback Strategy

- **Mechanism:** `udt rollback [--to <release>]` re-points `current` to a previous release directory and re-runs post-activate hooks + verify. Seconds, not minutes, because prior releases are kept on disk (`keepReleases: 5`).
- **Automatic:** if `verify` fails and `autoOnFailedVerify: true`, the engine swaps back to the previous release and exits with code 5.
- **Scope honesty — code-only:** rollback restores *code*. It does not reverse database migrations, uploaded media, queued jobs, or external side effects. Framework plugins must declare migration steps as `irreversible`, which:
  - forces an explicit `--allow-migrations` on protected environments, and
  - annotates the journal so `rollback` warns when crossing a migration boundary.
- **Doctrine:** for schema changes, prefer forward-fix and expand/contract migrations over pretending DB rollback works.

---

## 10. Assumptions Challenged (during this design)

- *"Universal" tool:* resisted building per-framework logic into core; everything framework-specific is a plugin, so "universal" means "universal kernel," not "kernel that knows every framework."
- *"Safe by default":* made concrete (dry-run default on protected envs, atomic activation, confirmation gates) instead of a slogan.
- *"Rollback":* scoped to code; DB rollback explicitly rejected as unsafe theater.
- *"AI-free runtime":* enforced structurally — no module has an AI dependency; AI's role is authoring plugins/templates/tests during development.
