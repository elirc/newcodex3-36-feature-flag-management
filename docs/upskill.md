# Feature Flag Management Upskill Lab

This guide turns the feature flag service into a training lab for deterministic bucketing, percentage rollouts, targeting rules, SDK evaluation, environments, and audit history. The whole backend is [server/src/index.ts](../server/src/index.ts), 42 lines long, and the most interesting part is the 4-line `bucketUser` function. This guide traces every line, measures the bucketing with plain Node, and builds exercises and review findings on top.

How to read it:

- **Code beats prose.** Line numbers refer to the committed files.
- **Verified versus inferred.** HTTP behaviour and bucket numbers quoted here were produced by running the code (see [Verification Notes](#verification-notes)). Install and dev commands are inferred from `package.json` and were not run.

## 1. What Is Actually Here

| Capability | In running code? | Where |
| --- | --- | --- |
| List flags | Yes, all environments, to anyone | [index.ts:18](../server/src/index.ts) |
| Update `enabled` / `rollout` | Yes, unauthenticated, not audited | [index.ts:20-26](../server/src/index.ts) |
| SDK evaluation | Yes | [index.ts:28-35](../server/src/index.ts) |
| Deterministic bucketing | Yes: SHA-256 of `flagKey:userKey`, mod 100 | [index.ts:37-40](../server/src/index.ts) |
| Targeting rules | **Equality only.** The rule's `op` is never read | index.ts:33 |
| Environments | **Stored but ignored.** Evaluation matches on key alone | index.ts:30 |
| SDK keys | **No.** Model only | [schema.prisma:32-38](../server/prisma/schema.prisma) |
| Audit events | **No.** Model only; no `/api/audit` route | [schema.prisma:40-48](../server/prisma/schema.prisma) |
| Create or delete flags, edit rules | **No routes** | none |
| Variants (multivariate flags) | **No.** Evaluation returns a boolean | none |
| Cache invalidation or streaming | **No** | none |
| UI calling the API | **No.** Hardcoded | [App.tsx](../client/src/App.tsx) |

## 2. Fast Track

| Goal | Command | Status |
| --- | --- | --- |
| Install | `npm install` from the parent monorepo root | Inferred, not run |
| Run API | `npm run dev -w @learning/feature-flag-management-server` (port 4036 or `$PORT`) | Inferred |
| Run UI | `npm run dev -w @learning/feature-flag-management-client` | Inferred |
| Seed | `npm run seed -w @learning/feature-flag-management-server` | Inferred. [seed.ts](../server/prisma/seed.ts) only exports a constant |

Both `tsconfig.json` files extend `../../../tsconfig.base.json`, which exists only in the parent `newcodex3` monorepo. The server's `package.json` lists an unused `@learning/shared`.

## 3. Complete Backend Trace

### 3.1 Seed flags (lines 12-15)

- `new_checkout` (production): enabled, rollout 25, one rule `{ field: "plan", op: "eq", value: "pro" }`.
- `ai_assist` (production): disabled, rollout 0, no rules.

Both are in `production`. There is no staging copy, so the environment bug in section 3.3 does not show with the seed data. It appears as soon as you add a second environment (E6).

### 3.2 `PATCH /api/flags/:flagId` (lines 20-26)

```ts
const input = z.object({ enabled: z.boolean().optional(), rollout: z.number().int().min(0).max(100).optional() }).parse(req.body);
Object.assign(flag, input);
```

- `rollout` must be an integer from 0 to 100. `101` was rejected, but as a 500 HTML `ZodError` (verified).
- `Object.assign` is a mass-assignment pattern, and here it is safe **only because zod strips unknown keys**. Sending `{"rollout":0,"key":"hijack","environment":"staging"}` changed only `rollout` (verified). If someone later "simplifies" this to `Object.assign(flag, req.body)`, any client can rename a flag or move it between environments.
- `{}` is a valid no-op and returns 200.
- No authentication, no actor, no audit event. A production rollout change leaves no trace.
- No optimistic concurrency. Two admins editing at once means the last write wins silently.

### 3.3 `POST /sdk/evaluate` (lines 28-35)

```ts
const flag = flags.find((item) => item.key === input.flagKey);
if (!flag || !flag.enabled) return res.json({ enabled: false, reason: "off" });
const bucket = bucketUser(input.flagKey, input.userKey);
const targeted = flag.rules.some((rule) => input.attributes[rule.field] === rule.value);
res.json({ enabled: targeted || bucket < flag.rollout, bucket, reason: targeted ? "target_match" : "percentage_rollout" });
```

Line by line:

1. **Lookup by key only (line 30).** `environment` is ignored, so with a `new_checkout` in both staging and production, every caller gets whichever comes first in the array. This is how "production reads the staging flag" happens. There is no environment input on the request, and no SDK key that would imply one.
2. **Unknown and disabled look identical (line 31).** A typo (`new_chekout`) and a deliberately disabled flag both return `{ enabled: false, reason: "off" }` (verified). SDK users cannot tell a misconfiguration from a decision. Return `reason: "flag_not_found"` for the first.
3. **Disabled beats everything.** This is the kill-switch property, and it holds: `ai_assist` returned off regardless of user (verified).
4. **Bucket (line 32)** is computed for every evaluation, even for targeted users.
5. **Targeting (line 33)** is strict equality on one attribute. `op` is never read, so a rule `{ op: "neq" }` would behave as `eq`. Matching is case-sensitive: `plan: "PRO"` did not match (verified).
6. **Combination (line 34)** is `targeted || bucket < rollout`. Targeting is an **override to on**. Verified: with rollout set to 0, a `pro` user was still enabled with `reason: "target_match"`. There is no way to express "never for these users" (a deny rule).
7. **Reason** is either `target_match` or `percentage_rollout`, even when the user is *out* of the rollout. The reason says which path decided; `enabled` says the result.

### 3.4 `bucketUser` (lines 37-40)

```ts
const hash = crypto.createHash("sha256").update(`${flagKey}:${userKey}`).digest("hex");
return parseInt(hash.slice(0, 8), 16) % 100;
```

- **Deterministic.** The same `(flagKey, userKey)` always gives the same bucket. In the verification run, `new_checkout:user-1` was bucket 94 (out of a 25% rollout) and `new_checkout:user-2` was bucket 7 (in).
- **Per-flag independence.** Including `flagKey` in the hash means a user who is in the first 25% for one flag is not automatically in the first 25% for every flag. Without it, the same unlucky users would test every experiment.
- **Monotonic rollouts.** Because the check is `bucket < rollout`, raising 25 to 50 keeps everyone who was already in. Checked over 2,000 users.
- **Uniformity.** Over 10,000 synthetic users, a 25% rollout enabled 2,478 users, and per-bucket counts ranged from 78 to 126 around the expected 100 (measured).
- **Modulo bias** is negligible: `2^32 mod 100 = 96`, so buckets 0-95 have one extra hash value out of about 42.9 million each.
- **Delimiter collisions.** `flagKey:userKey` is ambiguous if keys contain `:`. For example, flag `a:b` with user `c` and flag `a` with user `b:c` hash identically. This is harmless while flag keys are snake_case, but it is worth knowing.

## 4. Concept Chapters

### 4.1 Why not `Math.random()`

```ts
// Illustrative, not repo code.
return Math.random() < rollout / 100;
```

Random evaluation makes users flicker between experiences on every page load, and it makes experiments unanalysable. A hash of stable inputs gives the same answer on every server and every call, with no shared state. That is why evaluation can be cached at the edge or computed inside SDKs.

### 4.2 The evaluation order is a contract

Real flag systems document a strict order. This code implements the first four rows:

| Order | Step | This repo |
| --- | --- | --- |
| 1 | Flag missing, so return default | merged with "off" |
| 2 | Flag disabled, so off (kill switch) | yes |
| 3 | Individual targets / allow rules, so on | equality rules, OR'ed |
| 4 | Percentage rollout | `bucket < rollout` |
| 5 | Deny rules / prerequisites | absent |
| 6 | Variant selection | absent (boolean only) |

Changing the order is a breaking change for every application that depends on the flag. Write it down, then test it (E3).

### 4.3 Environments and SDK keys

The schema has the right shape: `Flag` is unique per `(environmentId, key)` (schema.prisma:29), and `SdkKey` belongs to an environment and is stored hashed (schema.prisma:36). The runtime ignores both. The intended flow is that the SDK sends its key, the server hashes it, finds the environment, and evaluates only that environment's flags. That makes the environment *implicit in the credential*, so a staging app cannot read production flags by accident.

### 4.4 Admin API versus SDK API

| | Admin (`/api/flags`) | SDK (`/sdk/evaluate`) |
| --- | --- | --- |
| Callers | people in the console | applications, possibly browsers |
| Credential | user session + role | read-only SDK key |
| Operations | read rules, mutate | evaluate only |
| Audit | every mutation | not needed per call |
| Today | open to anyone | open to anyone |

`GET /api/flags` currently returns every rule to anyone. Rules often encode business information ("enabled for customer X"), so this is a data exposure and not just a missing feature.

### 4.5 Flag changes are deployments

Flipping `new_checkout` from 25 to 100 changes production behaviour for every user, instantly. The minimum controls are an actor, a before and after, a timestamp, and a way to see it (`AuditEvent` in the schema). Stronger controls include approvals for production and scheduled changes.

### 4.6 Schema versus runtime drift

| Concept | schema.prisma | index.ts |
| --- | --- | --- |
| `Environment` entity | yes | a string on each flag |
| Unique `(environmentId, key)` | yes | not enforced; lookup ignores environment |
| `Flag.description` | required | absent |
| `rules Json` | free-form | `{field, op, value}` with `op` ignored |
| `SdkKey.keyHash` | yes | absent |
| `AuditEvent(actorId, action, payload)` | yes | absent |

## 5. Feature Traces

### Flow: Evaluate Flag

| Step | Owner | File:line | What happens | Risk |
| --- | --- | --- | --- | --- |
| Validate | zod | index.ts:29 | `flagKey`, `userKey`, attributes default `{}` | No SDK key |
| Find flag | evaluator | index.ts:30 | Match on key only | Cross-environment reads |
| Kill switch | evaluator | index.ts:31 | Missing or disabled means off | Typo indistinguishable from off |
| Bucket | evaluator | index.ts:32, 37-40 | SHA-256, mod 100 | Must never change once shipped |
| Target | evaluator | index.ts:33 | Equality only | `op` ignored; case-sensitive |
| Decide | evaluator | index.ts:34 | target OR rollout | No deny rules |

### Flow: Change Rollout

| Step | Owner | File:line | What happens | Risk |
| --- | --- | --- | --- | --- |
| Validate | zod | index.ts:21 | Integer 0-100 | 101 gives a 500, not a 400 |
| Find | handler | index.ts:22-23 | By ID; 404 text | none |
| Apply | handler | index.ts:24 | `Object.assign` with stripped input | Safe only while zod strips |
| Audit | none | n/a | Nothing | Untraceable production change |
| Propagate | none | n/a | SDKs read on every call | No cache, so nothing to invalidate yet |

## 6. Pattern Cards

### Pattern: Stable Percentage Rollout

**Problem:** Gradual release needs predictable cohorts.
**In this repo:** `bucketUser` (index.ts:37-40), deterministic, per-flag, monotonic (measured).
**Failure modes:** changing the hash input or algorithm reshuffles every user mid-rollout; a different formula in another SDK (see section 9) gives the same user different answers.

### Pattern: Rule Data, Not Code

**Problem:** Product teams need targeting.
**In this repo:** rules are data (`{field, op, value}`), never evaluated as code.
**Failure modes seen here:** `op` exists in the data but not in the evaluator, so the data promises more than the engine delivers.

### Pattern: SDK Key Boundary

**Problem:** Public apps need read-only flag evaluation.
**In this repo:** `SdkKey` model only.
**Failure modes:** admin credentials in client apps; an evaluation endpoint that also leaks rule contents.

## 7. Exercise Ladder

Each exercise has a **Goal** and a **Check**. Items marked *(plain node)* need only Node 22 and `node:crypto`. The reference solutions for E1, E2, E4, and E5 passed with `node --test` (7 tests). The rest need the monorepo install.

**E1. Reproduce the buckets** *(plain node)*
Goal: copy `bucketUser` into `bucket.mjs`.
Check: `bucketUser("new_checkout","user-1") === 94` and `bucketUser("new_checkout","user-2") === 7`, matching the live server.

**E2. Measure the distribution** *(plain node)*
Goal: bucket 10,000 synthetic users (`user-0` ... `user-9999`) and count how many fall under 25.
Check: the count is between 2,300 and 2,700 (the verification run got 2,478). Also assert that every user with bucket under 25 is also under 50 (monotonic rollouts).

**E3. Pin the evaluation order**
Goal: extract lines 30-34 into `evaluate(flag, input)` and write table-driven tests for: missing flag, disabled flag with a matching rule, targeted user at rollout 0, untargeted user in rollout, and untargeted user out of rollout.
Check: five tests pass, and each asserts both `enabled` and `reason`.

**E4. Typed operators** *(plain node)*
Goal: implement `OPS = { eq, neq, in, gte }` and `matches(rule, attrs)` that throws on an unknown `op`.
Check: `{seats: 12}` matches `gte 10`, `{seats: "12"}` does not (no string-to-number coercion), and `op: "regex"` throws. Then validate rules at write time so an unknown op can never be saved.

**E5. Compare against the .NET formula** *(plain node)*
Goal: implement the twin's bucket (`readUInt16LE(0) % 100` of the same SHA-256 digest).
Check: over 1,000 users, count how often the two formulas agree (the verification run found 17 of 1,000, about the 1% you would expect by chance). For `user-1` and `user-2` the .NET formula gives 58 and 56, so both are *out* of a 25% rollout, while the TypeScript formula puts `user-2` *in*.

**E6. Environment-aware evaluation**
Goal: add a staging copy of `new_checkout` (rollout 100) and an `environment` field on evaluate. Find the flag by `(environment, key)`.
Check: before your fix, a production request can return the staging flag, depending on array order. After it, each environment gets its own answer.

**E7. SDK keys**
Goal: add an in-memory list of `{ environment, keyHash }`. Require `Authorization: Bearer <sdk-key>` on `/sdk/evaluate`, hash it, and derive the environment from it, replacing E6's request field.
Check: no key returns 401, a staging key cannot evaluate production flags, and the raw key never appears in any response or log.

**E8. Distinguish not-found**
Goal: return `{ enabled: false, reason: "flag_not_found" }` for unknown keys.
Check: `new_chekout` and `ai_assist` now give different reasons.

**E9. Audit every mutation**
Goal: on PATCH, append `{ flagId, actorId, action: "flag.updated", payload: { before, after }, createdAt }`, with the actor from an `x-user-id` header, and add `GET /api/flags/:id/audit`.
Check: changing the rollout 25 to 50 records one event with `before.rollout === 25` and `after.rollout === 50`. A no-op `{}` PATCH records nothing (or records explicitly; decide and document).

**E10. Optimistic concurrency**
Goal: add a `version` number, require `If-Match: <version>` on PATCH, and return 409 on mismatch.
Check: two PATCHes with the same version: the first returns 200 and the second 409.

**E11. Variants**
Goal: replace the boolean with `variants: [{ key: "control", weight: 50 }, { key: "treatment", weight: 50 }]` and pick by cumulative weight using the same bucket.
Check: the same user always gets the same variant, and changing the weights from 50/50 to 40/60 moves only users with buckets 40-49.

**E12. Wire the console**
Goal: make [App.tsx](../client/src/App.tsx) load `/api/flags` and PATCH the rollout from a slider.
Check: after a PATCH, `/sdk/evaluate` for `user-2` flips as the rollout crosses 7.

## 7a. Reproduce the Probes

From the monorepo, after `npm install`, start the API (port 4036) and send these requests in order. The table records what the verification run observed. Keep it as a regression list while you work through the exercises.

| # | Request | Body | Observed | After E4/E6-E9 |
| --- | --- | --- | --- | --- |
| 1 | `POST /sdk/evaluate` | `{"flagKey":"new_checkout","userKey":"user-1"}` | `enabled:false, bucket:94, percentage_rollout` | unchanged (needs SDK key after E7) |
| 2 | `POST /sdk/evaluate` | `{"flagKey":"new_checkout","userKey":"user-2"}` | `enabled:true, bucket:7, percentage_rollout` | unchanged |
| 3 | same, `attributes:{"plan":"pro"}` | | `enabled:true, target_match` | unchanged |
| 4 | same, `attributes:{"plan":"PRO"}` | | `percentage_rollout` (case-sensitive) | your documented choice |
| 5 | `POST /sdk/evaluate` | `{"flagKey":"new_chekout","userKey":"user-2"}` | `enabled:false, reason:"off"` | `reason:"flag_not_found"` |
| 6 | `PATCH /api/flags/flag-1` | `{"rollout":101}` | 500 HTML `ZodError` | 400 JSON |
| 7 | `PATCH /api/flags/flag-1` | `{"rollout":0,"key":"hijack","environment":"staging"}` | 200, only `rollout` changed | 200 + one audit event |
| 8 | `POST /sdk/evaluate` (pro user, rollout now 0) | | `enabled:true, target_match` | unchanged: targeting overrides rollout |
| 9 | `PATCH /api/flags/flag-9` | `{"enabled":true}` | 404 text | 404 |
| 10 | `GET /api/audit` | none | 404 HTML (no route) | per-flag audit list via E9 |

Rows 1-3 are your bucketing test vectors. If a refactor changes any of them, every user's rollout membership has changed with it.

## 8. Senior Review Findings

| ID | Finding | Evidence | Impact | Fix |
| --- | --- | --- | --- | --- |
| F1 | Admin API unauthenticated; flags and rules world-readable and writable | index.ts:18-26 | Anyone can change production behaviour | Auth + roles |
| F2 | SDK endpoint has no key; environment ignored in lookup | index.ts:29-30 | Cross-environment reads; config exposure | E6, E7 |
| F3 | Mutations not audited | no audit code; `/api/audit` returned 404 | Untraceable incidents | E9 |
| F4 | Rule `op` ignored | index.ts:33 | Rules do not do what they say | E4 |
| F5 | Unknown flag looks like an "off" flag | index.ts:31; `new_chekout` gave `reason: "off"` | Silent misconfiguration | E8 |
| F6 | Validation errors become 500 HTML | `rollout: 101` returned 500 | Console cannot show useful errors | JSON error handler |
| F7 | `Object.assign` safe only through zod stripping | index.ts:24; the hijack attempt was ignored (verified) | A refactor away from mass assignment | Explicit field copy |
| F8 | Last write wins | index.ts:24 | Lost updates | E10 |

Strengths to keep: deterministic per-flag hashing with monotonic rollouts (measured), a kill switch that overrides targeting, rules stored as data rather than code, and zod stripping that blocks key and environment edits (verified).

## 9. Cross-Stack Comparison (TypeScript vs the `-net` twin)

| Concern | TypeScript (this repo) | .NET twin `Program.cs` |
| --- | --- | --- |
| Hash | SHA-256 of `flagKey:userKey` | same input, same algorithm |
| Bucket from digest | first 4 bytes, big-endian (hex parse), mod 100 | `BitConverter.ToUInt16(hash, 0)`: first 2 bytes, little-endian on x86/ARM, mod 100 |
| Same user, same flag | `user-2` gets bucket 7 | `user-2` gets bucket 56 (computed in Node, E5) |
| Modulo bias | 96 of 2^32 values | 36 of 65,536 values (about 0.15% relative skew toward 0-35) |
| Rollout over 100 | rejected (500) | silently clamped by `Math.Clamp` |
| Missing `attributes` | defaults to `{}` | `Dictionary` is `null`, and `.TryGetValue` would throw a 500 (*verify*) |
| Attribute matching | `===` on raw JSON values | `value?.ToString() == rule.Value` on a `JsonElement` (*verify* string behaviour) |
| Environment in lookup | ignored | ignored |
| Health route | yes | no |

The bucketing mismatch is the key lesson. **Two implementations of "the same" hash-based rollout disagree for about 99% of users.** If one service evaluates in TypeScript and another in .NET, a user can see the new checkout on one page and the old one on the next. Real SDK families publish the exact algorithm and ship cross-language test vectors, which is what E1 and E5 are.

## 10. Debugging Scenarios

1. **"A user flickers between on and off."** Check the bucketing input. Is `userKey` stable (not a session ID or anonymous ID that changes)? Are two services using different formulas (section 9)?
2. **"Production is reading the staging flag."** Lookup ignores the environment (F2). Check array order and add E6/E7.
3. **"We set rollout to 0 but some users still see it."** Those users match a targeting rule, and targeting overrides the rollout (section 3.3, step 6). The response's `reason: "target_match"` tells you.
4. **"Our `neq` rule enables the wrong users."** `op` is ignored, so `neq` behaves as `eq` (F4).
5. **"Who turned this on?"** There is no audit (F3). Until E9, you cannot know.
6. **"The SDK says off, but the console says enabled."** Compare the exact flag key. A typo returns `reason: "off"` (F5).

## 11. Contribution Practice

Good first tickets: E8, a JSON error handler, a flag create route with a unique `(environment, key)`, and replacing `Object.assign` with explicit fields.

Mid-level tickets: E4 (typed rules), E6 + E7 (environments and SDK keys), E9 (audit), E10 (concurrency).

Senior projects: E11 (variants), streaming updates to SDKs (server-sent events) with local evaluation, edge-cached evaluation, and kill-switch safety (a change that cannot be blocked by a broken deploy).

## 12. Interview Prep From This App

- **System design:** "Design LaunchDarkly-lite." Cover deterministic bucketing, the evaluation order contract, environments via SDK keys, the admin/SDK split, audit, and propagation (polling, streaming, edge).
- **Code review:** why `Math.random()` is wrong, and why changing the hash input later is a production incident.
- **Puzzle:** "Two services disagree on whether user-2 is in the 25% rollout." Expected answer: different bucket formulas (section 9).
- **Concept:** why including `flagKey` in the hash matters.

## 13. Risk Register

| Risk | Evidence | Impact | Confidence | Suggested fix |
| --- | --- | --- | --- | --- |
| SDK endpoint unauthenticated | index.ts:28-29 | Flag config exposure | High (read) | E7 |
| Environment ignored | index.ts:30 | Wrong config in production | High (read) | E6 |
| Rule language shallow, `op` ignored | index.ts:33 | Wrong targeting | High (run) | E4 |
| Audit events not written | no audit code | Weak change history | High (run) | E9 |
| Cross-stack bucket mismatch | index.ts:39 vs twin Program.cs:39 | Inconsistent user experience | High (computed) | One documented algorithm + test vectors |

## Verification Notes

Refined on 2026-10-06 against the committed code.

What was run:

- `server/src/index.ts` was copied to a scratch folder, its imports were pointed at already-installed Express 4.22, zod 3.25, and cors 2.8, and helmet was replaced by a pass-through stub (security headers were **not** verified). The copy was run with `node --experimental-strip-types` (Node 22.16) and probed with `fetch`. Buckets 94 and 7, the `PRO` case mismatch, the typo returning `off`, targeting overriding rollout 0, the 500 on `rollout: 101`, the ignored `key`/`environment` fields, and the 404 on `/api/audit` all come from that run.
- Bucketing properties (determinism, the 2,478 of 10,000 distribution, monotonicity, the modulo-bias arithmetic, 17 of 1,000 agreement with the .NET formula, and .NET buckets 58 and 56) and the typed-operator reference were checked with `node --test` (7 tests). The .NET formula was reproduced in Node from `Program.cs`, assuming a little-endian machine; the .NET code itself was not run.

Not run: `npm install`, `tsc`, Prisma, Vite, the React client, and `dotnet`.
