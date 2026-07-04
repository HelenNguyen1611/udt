# Universal Delivery Toolkit — Domain Model (v2)

**Status:** Approved architecture v2 → domain design.
**Scope:** Business domain only. No implementation, no code, no libraries.

---

## 0. Bounded Contexts & Ubiquitous Language

Three bounded contexts. Terms mean exactly one thing inside each.

| Context | Purpose | Owns |
|---|---|---|
| **Delivery** (core) | Getting an Artifact live on an Environment, safely | Artifact, Deployment, Release, Rollback, Lock, Verification |
| **Configuration** | Describing projects, environments, targets, policies | Project, Environment, Target, Secret references |
| **Observation** | Immutable record of what happened | Journal, Audit entries, Domain Events |

**Ubiquitous language (contract, not suggestion):**
- An **Artifact** is *built*. A **Release** is *staged*. A Release is *activated*. A **Deployment** is the *process* that does all three for one Environment.
- "Deploy" never means "build" alone. "Rollback" never implies data restoration — it is re-activation of a prior Release (code only).
- **Active** means "the Release traffic is served from." Exactly one per Environment.

---

## 1. Core Entities

### 1.1 Project
- **Identity:** ProjectName (unique within a workspace).
- **Nature:** Aggregate root (Configuration context).
- **Responsibility:** Declares what is being delivered — the project type (wordpress, laravel, react, static, node), its Environments, shared-path policy, verification policy, rollback policy.
- **Contains:** Environments (entities), SharedPathPolicy, RetentionPolicy, CheckSuite (VOs).
- **Lifecycle:** Defined → Amended (versioned) → Retired. A Project is configuration; it is never "running." Amendments produce a new ConfigRevision (VO) so every Deployment records which revision of the Project it executed under.

### 1.2 Environment
- **Identity:** EnvironmentName, scoped to its Project (`acme/production`).
- **Nature:** Entity inside the Project aggregate.
- **Responsibility:** A named destination with a protection level and policies: which Target(s), which base URL, whether protected (confirmation + clean-artifact-only), which ActivationStrategy.
- **Lifecycle:** Declared → (optionally) Protected → Retired. An Environment cannot be deleted while it has an Active Release (retire requires explicit decommission).

### 1.3 Target
- **Identity:** TargetAddress (host + user + base path) within an Environment.
- **Nature:** Entity inside the Project aggregate (child of Environment).
- **Responsibility:** One machine (or endpoint) that hosts Releases. Knows its capabilities (symlinks allowed? shell available?) as declared facts, verified by preflight.
- **Lifecycle:** Declared → Trusted (host key pinned) → Retired. A Deployment may not touch an untrusted Target.

### 1.4 Artifact
- **Identity:** ArtifactId = content hash (identity *is* the bytes).
- **Nature:** Aggregate root (Delivery context). **Immutable once Sealed.**
- **Responsibility:** The unit of promotion and the unit of truth. Carries a Manifest: GitRevision (sha + dirty flag), toolchain fingerprint, file checksums, project type, build timestamp.
- **Lifecycle:** `Building → Sealed → Expired`. Sealing is one-way; any mutation after Sealed is a domain violation, not an error state.
- **Key rule:** an Artifact built from a dirty working tree is Sealed with `dirty=true` and is *permanently ineligible* for protected Environments. Dirtiness cannot be laundered.

### 1.5 Release
- **Identity:** ReleaseId = (EnvironmentName, timestamp, ArtifactId).
- **Nature:** Entity inside the **ReleaseLedger** aggregate (one ledger per Environment).
- **Responsibility:** A specific Artifact materialized on a specific Environment's Target(s). A Release is a *place*, an Artifact is a *thing*: the same Artifact can yield many Releases (staging, production, re-deploys).
- **Lifecycle:** `Staged → Active → Superseded → Pruned`, with `Staged → Abandoned` if its Deployment aborts. Reactivation (rollback) moves Superseded → Active again.

### 1.6 Deployment
- **Identity:** DeploymentId (unique per attempt — retries are new Deployments referencing the same Artifact).
- **Nature:** Aggregate root (Delivery context). The central process object.
- **Responsibility:** Orchestrates one attempt to make one Artifact the Active Release of one Environment: owns its DeploymentPlan, executes DeploymentSteps, runs Verification, decides Rollback. Records initiator, ConfigRevision, FencingToken.
- **Lifecycle:** see state machine (§4.1).

### 1.7 DeploymentPlan
- **Identity:** None independent — value-like child of Deployment (a Plan is *of* a Deployment).
- **Nature:** Immutable once approved; the Deployment executes exactly this plan or fails.
- **Responsibility:** The ordered list of DeploymentSteps with predicted effects, computed before anything is touched. The Plan is what a human approves for protected Environments; execution may not deviate from it (no step insertion at runtime).

### 1.8 DeploymentStep
- **Identity:** StepId (ordinal + name) within its Plan.
- **Nature:** Entity within the Deployment aggregate.
- **Responsibility:** One unit of work with declared properties: phase (pre-activation / activation / post-activation), resumable (yes/no), reversible (yes/no), effect scope (local / remote-staging / remote-live). These declarations — not runtime discovery — drive error handling.
- **Lifecycle:** `Pending → Running → Succeeded | Failed | Skipped`.
- **Special classification:** a step marked `irreversible` (e.g., database migration) creates a **MigrationBoundary** on the ledger when it succeeds.

### 1.9 Verification
- **Identity:** Child of a Deployment (or of a Rollback).
- **Nature:** Entity within the Deployment aggregate.
- **Responsibility:** Executes the Environment's CheckSuite against the live URL after activation; produces a VerificationReport (evidence per check). It is judgment, not action: Verification never mutates a Target.
- **Lifecycle:** `Pending → Running → Passed | Failed | Inconclusive` (Inconclusive = checks couldn't run, e.g., network; policy decides whether that fails the Deployment — default: it does, for protected Environments).

### 1.10 Rollback
- **Identity:** RollbackId; references the Deployment that triggered it (or a human request) and the Release it restores.
- **Nature:** Entity within the Deployment aggregate when automatic; its own short-lived aggregate when human-initiated (`udt rollback`).
- **Responsibility:** Re-activate a prior retained Release and re-verify. **Scope: code only** — it must warn (and on protected Environments, demand confirmation) when the restoration crosses a MigrationBoundary.
- **Lifecycle:** `Requested → Activating → Verifying → Completed | Failed`. A Failed Rollback is the domain's most severe state: it halts everything and demands a human (no automatic retry cascades).

### 1.11 Journal
- **Identity:** One per Environment (plus a local mirror per workspace).
- **Nature:** Aggregate root (Observation context). **Append-only.**
- **Responsibility:** The authoritative history: every Domain Event relevant to the Environment, including aborted and rejected attempts. Answers "what is live, who did it, from which Artifact, under which ConfigRevision." The ReleaseLedger's state must always be re-derivable from the Journal (Journal is the source of truth; the ledger is a projection).
- **Lifecycle:** Created with the Environment's first Deployment → appended forever → compacted (old entries summarized, never silently dropped) → archived at Environment retirement.

### 1.12 Secret
- **Identity:** SecretRef (a *name*, e.g., `SSH_KEY_STAGING`) — the domain never identifies a secret by its value.
- **Nature:** SecretRef is a Value Object in Configuration; the resolved secret is a transient capability inside Delivery, never persisted, never an entity.
- **Responsibility:** Grant a Deployment the ability to authenticate/decrypt without the value ever entering config, plans, journals, events, or logs. Resolution is auditable (that it happened, and which ref), the value is not.
- **Lifecycle:** Referenced → Resolved (scoped to one Deployment) → Discarded. No other states exist.

### 1.13 Lock
- **Identity:** LockId per Environment; carries owner, acquisition time, TTL, and a monotonically increasing **FencingToken**.
- **Nature:** Aggregate root (Delivery context), one per Environment.
- **Responsibility:** Mutual exclusion of Deployments/Rollbacks per Environment. The FencingToken it issues must be presented at every live-effect step (activation, prune); a stale token is refused even if the process holding it is still alive.
- **Lifecycle:** `Free → Held → Released | Expired | Stolen`. Stealing (`--steal`) increments the FencingToken, permanently invalidating the previous holder.

---

## 2. Value Objects

Immutable, compared by value, no lifecycle:

| Value Object | Meaning | Notable constraint |
|---|---|---|
| **ArtifactId** | content hash of sealed artifact | identity = bytes |
| **Manifest** | file list + checksums + GitRevision + toolchain fingerprint | sealed with the Artifact |
| **GitRevision** | commit sha + `dirty` flag | dirty is sticky |
| **ConfigRevision** | hash of the resolved Project configuration | recorded on every Deployment |
| **TargetAddress** | host, user, base path | equality defines "same target" |
| **HostKeyFingerprint** | pinned server identity | required before first live effect |
| **ProtectionLevel** | open / protected | protected ⇒ confirmation + clean artifact |
| **ActivationStrategy** | symlink-swap / restart-swap / dir-rename-swap / in-place-sync | each declares whether it is atomic; non-atomic strategies must say so in the Plan |
| **SharedPathPolicy** | paths persisted across Releases | disjoint from artifact paths |
| **RetentionPolicy** | keep-N releases / artifacts | N ≥ 2 (rollback requires a predecessor) |
| **CheckSuite / Check** | verification spec (URL, expectation) | declarative only |
| **VerificationReport** | outcomes + evidence | immutable once issued |
| **StepOutcome** | status, duration, error code, remediation hint | |
| **FencingToken** | monotonic integer per Environment | never reused, never decreases |
| **MigrationBoundary** | marker between two Releases in the ledger | created by an irreversible step succeeding |
| **SecretRef** | name of a secret | value never appears in the domain |
| **DeploymentMode** | plan / execute | plan mode can have no remote effects |
| **ConfirmationToken** | explicit `--confirm=<env>` evidence | recorded in Journal |
| **Timestamp / Duration / Initiator** | who/when | Initiator = human or CI identity |

---

## 3. Aggregates and Their Boundaries

| Aggregate root | Members | Boundary rationale |
|---|---|---|
| **Project** | Environments, Targets, policies | Configuration changes as one consistent unit; produces ConfigRevisions |
| **Artifact** | Manifest | Immutability is the invariant; no other object may live inside it |
| **Deployment** | Plan, Steps, Verification, (auto-)Rollback | The transactional unit of "one attempt"; everything that must stay consistent during an attempt is inside |
| **ReleaseLedger** (per Environment) | Releases, MigrationBoundaries, Active pointer | The "exactly one Active Release" invariant must be enforced in one place |
| **Lock** (per Environment) | FencingToken sequence | Mutual exclusion cannot span aggregates |
| **Journal** (per Environment) | Entries | Append-only truth; projections (ledger views, reports) derive from it |

**Cross-aggregate references are by identity only** (a Deployment holds an ArtifactId and an EnvironmentName, never the objects). Cross-aggregate consistency is achieved through Domain Events, with one deliberate exception: **activation** performs a synchronous, fencing-token-guarded handshake between Deployment and ReleaseLedger, because "which Release is Active" cannot be eventually consistent.

---

## 4. State Machines

### 4.1 Deployment

```mermaid
stateDiagram-v2
    [*] --> Planned : plan computed & (if protected) confirmed
    Planned --> Locked : lock acquired (fencing token issued)
    Planned --> Rejected : policy refuses (dirty artifact, untrusted target)
    Locked --> Transferring
    Transferring --> Preparing : release staged
    Preparing --> Activating : pre-activation steps done
    Transferring --> AbortedClean : failure (no live effect)
    Preparing --> AbortedClean : failure (no live effect)
    Activating --> Verifying : activation strategy completed
    Activating --> RollingBack : activation failed mid-swap
    Verifying --> Succeeded : all checks pass
    Verifying --> RollingBack : checks fail & auto-rollback on
    Verifying --> FailedLive : checks fail & auto-rollback off
    RollingBack --> RolledBack : prior release re-active & re-verified
    RollingBack --> RollbackFailed : restoration failed — HUMAN REQUIRED
    Succeeded --> [*] : finalize (prune, unlock, journal)
    AbortedClean --> [*] : cleanup staged dir, unlock
    RolledBack --> [*]
    Rejected --> [*]
```

Terminal states: **Succeeded, AbortedClean, Rejected, RolledBack, FailedLive, RollbackFailed.**
Every terminal state releases the Lock — except RollbackFailed, which intentionally *holds* it so no one deploys onto a broken Environment without stealing the lock (a deliberate human act).

### 4.2 Artifact

```mermaid
stateDiagram-v2
    [*] --> Building
    Building --> Sealed : manifest computed, content-hash assigned
    Building --> Discarded : build failed
    Sealed --> Expired : retention policy
    Sealed --> Sealed : promoted / redeployed (no state change — immutable)
    Expired --> [*]
    Discarded --> [*]
```

### 4.3 Release

```mermaid
stateDiagram-v2
    [*] --> Staged : transfer complete
    Staged --> Active : activation (fenced)
    Staged --> Abandoned : deployment aborted
    Active --> Superseded : another release activated
    Superseded --> Active : rollback / reactivation (fenced)
    Superseded --> Pruned : retention (never the rollback anchor)
    Abandoned --> Pruned
    Pruned --> [*]
```

### 4.4 Lock

```mermaid
stateDiagram-v2
    [*] --> Free
    Free --> Held : acquire (token = n+1)
    Held --> Free : release by owner
    Held --> Expired : TTL elapsed
    Held --> Stolen : steal (token = n+1, old token dead)
    Expired --> Held : acquire (token = n+1)
    Stolen --> Free : new owner releases
```

---

## 5. Relationships

```mermaid
erDiagram
    PROJECT ||--|{ ENVIRONMENT : declares
    ENVIRONMENT ||--|{ TARGET : "hosts on"
    ENVIRONMENT ||--|| RELEASE_LEDGER : "has one"
    ENVIRONMENT ||--|| LOCK : "guarded by"
    ENVIRONMENT ||--|| JOURNAL : "recorded in"
    ARTIFACT ||--o{ RELEASE : "materialized as"
    RELEASE_LEDGER ||--o{ RELEASE : contains
    RELEASE_LEDGER ||--o{ MIGRATION_BOUNDARY : marks
    DEPLOYMENT }o--|| ARTIFACT : "ships (by id)"
    DEPLOYMENT }o--|| ENVIRONMENT : "targets (by name)"
    DEPLOYMENT ||--|| DEPLOYMENT_PLAN : "executes exactly"
    DEPLOYMENT_PLAN ||--|{ DEPLOYMENT_STEP : orders
    DEPLOYMENT ||--o| VERIFICATION : judges
    DEPLOYMENT ||--o| ROLLBACK : "may trigger"
    ROLLBACK }o--|| RELEASE : restores
    DEPLOYMENT }o--|| CONFIG_REVISION : "ran under"
```

Cardinal facts: one Artifact → many Releases; one Environment → at most one Active Release, at most one running Deployment (Lock); a Deployment → exactly one Artifact, one Environment, one Plan; retries are new Deployments.

---

## 6. Responsibilities (one line each — the "single reason to change")

| Object | Sole responsibility |
|---|---|
| Project | declare *what* exists and its policies |
| Environment | declare *where* and *how protected* |
| Target | declare *which machine* and its trusted identity |
| Artifact | be the immutable, identifiable *thing shipped* |
| Deployment | run one attempt, correctly, to a terminal state |
| DeploymentPlan | pre-commit the exact steps a human can approve |
| DeploymentStep | do one declared-scope unit of work |
| Release | be one materialization of an Artifact on an Environment |
| ReleaseLedger | guarantee exactly-one-Active and boundary bookkeeping |
| Verification | judge liveness with evidence, mutate nothing |
| Rollback | restore a prior Release, honestly scoped to code |
| Lock | serialize live effects per Environment via fencing |
| Journal | remember everything, forever, append-only |
| SecretRef | name a capability without ever containing it |

---

## 7. Invariants (must always hold)

1. **Exactly one Active Release per Environment** — enforced by the ReleaseLedger; even mid-rollback the transition is a single fenced swap.
2. **A Sealed Artifact never changes.** Same ArtifactId ⇒ same bytes ⇒ same behavior claims.
3. **Protected Environments accept only clean-tree Artifacts** (`dirty=false`) and require a ConfirmationToken.
4. **No live effect without a valid FencingToken.** Activation, reactivation, and pruning verify the token against the Lock; stale tokens are refused unconditionally.
5. **Execution equals Plan.** A Deployment performs exactly the steps in its approved Plan — no runtime additions, no reordering.
6. **Pre-activation failures have zero live impact** — guaranteed by step effect-scope declarations: no step before the activation phase may declare (or perform) `remote-live` effects.
7. **The rollback anchor is never pruned.** Retention may not delete the most recent Superseded Release while it is the only rollback path, and N ≥ 2 always.
8. **Secret values never appear in** Plans, Steps' recorded outcomes, Journal entries, Domain Events, or VerificationReports. Only SecretRefs do.
9. **Journal is append-only** and sufficient to reconstruct the ReleaseLedger from scratch.
10. **Every Deployment reaches a terminal state** — no eternal "in progress"; a crashed Deployment is finalized (from the journal) as AbortedClean or detected as interrupted-post-activation on the next preflight.
11. **Crossing a MigrationBoundary backwards requires explicit human confirmation.**
12. **An untrusted Target (no pinned HostKeyFingerprint) receives no bytes and no commands.**

## 8. What Should NEVER Happen (anti-invariants — each is a designed-out bug class)

- Two Deployments concurrently in `Activating` on one Environment (Lock + fencing).
- Traffic served from a half-written Release (activation strategies either are atomic or declare they are not, and non-atomic ones are forbidden on protected Environments by default).
- A rollback that silently reverses a database migration (MigrationBoundary gate).
- A production Deployment whose Artifact cannot be re-derived (dirty-tree rejection + content-hash identity).
- A pruned Release that was the only rollback path (Invariant 7).
- A secret value in any persisted or emitted record (Invariant 8).
- A Deployment that "succeeds" without Verification having reached a verdict (Inconclusive ≠ Passed).
- Journal rewritten, reordered, or truncated (append-only; compaction summarizes, never erases outcomes).
- A stale lock holder (expired/stolen token) performing a live effect (fencing).
- Plan-mode execution touching a remote host (DeploymentMode invariant).

---

## 9. Domain Events

Past-tense facts, immutable, journaled. Payloads carry identities and value objects only — never secret values.

**Artifact:** `ArtifactSealed`, `ArtifactExpired`
**Deployment lifecycle:** `DeploymentPlanned`, `DeploymentRejected`, `DeploymentConfirmed`, `LockAcquired`, `TransferCompleted`, `ReleaseStaged`, `PreparationCompleted`, `ReleaseActivated` (carries FencingToken), `VerificationPassed`, `VerificationFailed`, `VerificationInconclusive`, `DeploymentSucceeded`, `DeploymentAborted`, `DeploymentFailedLive`
**Rollback:** `RollbackInitiated` (auto|human), `MigrationBoundaryCrossed` (direction, confirmation ref), `RollbackCompleted`, `RollbackFailed`
**Ledger/housekeeping:** `ReleaseSuperseded`, `ReleaseAbandoned`, `ReleasePruned`
**Lock:** `LockReleased`, `LockExpired`, `LockStolen` (old/new owner, new token)
**Secrets/trust (audit-relevant):** `SecretResolved` (ref only), `TargetTrusted`, `TargetTrustRefused`

Consumers: the Journal (always), the ReleaseLedger projection, notification hooks, and audit reporting. No consumer may veto an event — events are facts, not requests.

---

## 10. Sequence Diagrams

### 10.1 Happy path: deploy a promoted artifact to production

```mermaid
sequenceDiagram
    actor Op as Initiator
    participant D as Deployment
    participant A as Artifact
    participant L as Lock (env)
    participant RL as ReleaseLedger
    participant T as Target
    participant V as Verification
    participant J as Journal

    Op->>D: deploy production --artifact <id> --confirm=production
    D->>A: assert Sealed, dirty=false
    D->>D: compute Plan (DeploymentPlanned)
    Op->>D: approve plan (DeploymentConfirmed)
    D->>L: acquire → FencingToken n
    L-->>D: Held(n) (LockAcquired)
    D->>T: transfer artifact → staged release dir
    D->>RL: register Release(Staged) (ReleaseStaged)
    D->>T: prepare (shared links, warmup)
    D->>RL: activate(ReleaseId, token n)
    RL->>RL: check token, swap Active pointer (ReleaseActivated)
    D->>V: run CheckSuite
    V-->>D: Passed (VerificationPassed)
    D->>RL: prune per retention (token n)
    D->>L: release (LockReleased)
    D->>J: all events appended throughout
    D-->>Op: Succeeded
```

### 10.2 Failed verification → automatic rollback

```mermaid
sequenceDiagram
    participant D as Deployment
    participant RL as ReleaseLedger
    participant V as Verification
    participant R as Rollback
    participant L as Lock (env)
    participant J as Journal

    D->>RL: activate(new Release, token n) — ReleaseActivated
    D->>V: run CheckSuite
    V-->>D: Failed (VerificationFailed)
    D->>R: initiate (RollbackInitiated: auto)
    R->>RL: boundary check: MigrationBoundary crossed?
    alt no boundary
        R->>RL: reactivate previous Release (token n)
        RL-->>R: Active restored (ReleaseActivated)
        R->>V: re-verify previous Release
        V-->>R: Passed
        R-->>D: RollbackCompleted → Deployment = RolledBack
        D->>L: release lock
    else boundary crossed
        R-->>D: halt — human confirmation required
        Note over D,L: Deployment = FailedLive, lock HELD,<br/>journal records why
    end
    D->>J: events appended throughout
```

### 10.3 Concurrent deploy attempt (designed-out failure)

```mermaid
sequenceDiagram
    participant D1 as Deployment #1
    participant D2 as Deployment #2
    participant L as Lock (env)
    participant RL as ReleaseLedger

    D1->>L: acquire → token 7 (Held)
    D2->>L: acquire → refused (Held by #1)
    D2-->>D2: Rejected (or wait/backoff)
    Note over D1: #1 stalls; operator steals
    D2->>L: steal → token 8 (LockStolen)
    D1->>RL: activate(..., token 7)
    RL-->>D1: REFUSED — stale fencing token
    D2->>RL: activate(..., token 8) → ok
```

---

## 11. Lifecycle Summary (one line per entity)

| Entity | Lifecycle |
|---|---|
| Project | Defined → Amended* → Retired |
| Environment | Declared → [Protected] → Retired (only with no Active Release) |
| Target | Declared → Trusted → Retired |
| Artifact | Building → Sealed → Expired |
| Release | Staged → Active ⇄ Superseded → Pruned (or Staged → Abandoned) |
| Deployment | Planned → Locked → Transferring → Preparing → Activating → Verifying → terminal |
| DeploymentPlan | Computed → Approved → Executed (immutable after approval) |
| DeploymentStep | Pending → Running → Succeeded/Failed/Skipped |
| Verification | Pending → Running → Passed/Failed/Inconclusive |
| Rollback | Requested → Activating → Verifying → Completed/Failed |
| Journal | Created → Appended* → Compacted* → Archived |
| Secret (resolved) | Referenced → Resolved → Discarded |
| Lock | Free ⇄ Held → Released/Expired/Stolen |

---

## 12. Open Domain Questions (flagged, not hidden)

1. **Multi-host Environments:** is a Release "Active" when active on all hosts or any? Proposed: the ledger tracks per-host activation; the Environment is Active only when all hosts serve the same ReleaseId; mixed state is a first-class (alarming) ledger condition, not an error swallowed.
2. **Inconclusive verification on unprotected environments:** fail or warn? Proposed default: warn on open, fail on protected.
3. **Artifact retention vs Release retention** are separate policies (an Expired Artifact with a still-on-disk Release is fine; re-deploying it is not). Needs a policy statement in config.
