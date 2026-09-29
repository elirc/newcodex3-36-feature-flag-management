# Feature Flag Management Upskill Lab

This guide turns the feature flag service into a training lab for rollout percentages, deterministic bucketing, targeting rules, SDK evaluation, environment config, audit history, and cache invalidation.

## Fast Track

| Goal | Command | Status |
| --- | --- | --- |
| Install | `npm install` from repo root | Inferred, not run |
| Run API | `npm run dev -w @learning/feature-flag-management-server` | Inferred, not run |
| Run UI | `npm run dev -w @learning/feature-flag-management-client` | Inferred, not run |
| Seed | `npm run seed -w @learning/feature-flag-management-server` | Inferred, not run |

First files to open:

1. [schema.prisma](../server/prisma/schema.prisma) - environments, flags, SDK keys, audit events.
2. [index.ts](../server/src/index.ts) - flag updates and SDK evaluation.
3. [App.tsx](../client/src/App.tsx) - flag console and rollout visualization.

## Key Flows

### Flow: Evaluate Flag

| Step | Owner | File | What happens | Risk |
| --- | --- | --- | --- | --- |
| Validate payload | SDK API | [index.ts](../server/src/index.ts) | Requires flag key and user key | Missing SDK key auth |
| Match targeting | Evaluator | [index.ts](../server/src/index.ts) | Checks attributes against rules | Rule language is shallow |
| Bucket user | Evaluator | [index.ts](../server/src/index.ts) | Hashes flag/user into 0-99 | Must stay stable forever |

### Flow: Change Rollout

| Step | Owner | File | What happens | Risk |
| --- | --- | --- | --- | --- |
| Validate rollout | API | [index.ts](../server/src/index.ts) | Restricts value 0-100 | Needs permission check |
| Persist flag | Schema | [schema.prisma](../server/prisma/schema.prisma) | Stores enabled and rollout | Needs audit event |
| Invalidate cache | Future infra | N/A | SDKs should refresh quickly | Stale flags during incident |

## Stack Mastery

**Deterministic bucketing:** The same user should remain in or out of rollout unless rollout changes.

**Environment separation:** Staging and production flags need separate config and SDK keys.

**SDK shape:** Evaluation endpoints should be fast, cacheable, and stable because application code depends on them.

**Auditability:** Flag changes are production changes. Treat them like deployments.

## Pattern Cards

### Pattern: Stable Percentage Rollout

**Problem:** Gradual release needs predictable cohorts.
**Real example:** `bucketUser` in [index.ts](../server/src/index.ts).
**Failure modes:** random evaluation per request, users flickering between variants.

### Pattern: Rule Data, Not Code

**Problem:** Product teams need targeting.
**Real example:** `Flag.rules` in [schema.prisma](../server/prisma/schema.prisma).
**Failure modes:** evaluating arbitrary user-provided JavaScript.

### Pattern: SDK Key Boundary

**Problem:** Public apps need read-only flag evaluation.
**Real example:** `SdkKey` in [schema.prisma](../server/prisma/schema.prisma).
**Failure modes:** admin API keys in client apps.

## Code Reading Gym

1. Annotate [index.ts](../server/src/index.ts): bucket hash and rollout comparison.
2. Annotate [schema.prisma](../server/prisma/schema.prisma): environment and SDK key separation.
3. Annotate [App.tsx](../client/src/App.tsx): controls needed for safe rollout changes.

Fake-code contrast:

```ts
// Illustrative fake code: not from this repo.
return Math.random() < rollout / 100;
```

Better shape: hash user and flag into a stable bucket.

## Quality Engineering

Testing recipes:

- Same user/flag always receives same bucket.
- Rollout 0 disables non-targeted users.
- Rollout 100 enables all eligible users.
- Targeting rule overrides percentage rollout.
- Disabled flag always evaluates false.

Debug scenarios:

1. User flickers: inspect bucketing input.
2. Production reads staging flag: inspect environment key.
3. Flag change not visible: inspect cache invalidation.

Security checklist:

- Authenticate admin flag mutations.
- Use read-only SDK keys for evaluation.
- Audit all flag changes.
- Rate-limit SDK endpoint.

## Contribution Practice

Good first tickets: add flag create form, add audit list, add environment switcher.

Mid-level tickets: add variants, add rule builder, add SDK key auth.

Senior projects: design streaming flag updates, design edge-cached evaluation, design kill switch safety.

## Interview Prep From This App

System design: Design LaunchDarkly-lite. Mid-level focus: bucketing, targeting, environments, SDK contracts, caching.

Code review: Block random rollout logic or unaudited production flag mutations.

## Risk Register

| Risk | Evidence | Impact | Confidence | Suggested fix |
| --- | --- | --- | --- | --- |
| SDK endpoint unauthenticated | [index.ts](../server/src/index.ts) | Flag config exposure | High | Enforce SDK key |
| Rule language shallow | [index.ts](../server/src/index.ts) | Limited targeting | Medium | Typed rule evaluator |
| Audit events not written | [schema.prisma](../server/prisma/schema.prisma) | Weak change history | Medium | Audit middleware |

## Verification Notes

Created on 2026-07-05. No installs, builds, database migrations, SDK clients, or tests were run.
