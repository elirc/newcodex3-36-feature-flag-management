# 36. Feature Flag Management Service

A JS/React/TypeScript/Node learning app about feature flags: environments, rollout percentages, deterministic bucketing, targeting rules, SDK-style evaluation, and audit history.

This repo is one app from the `newcodex3` learning monorepo (`apps/36-feature-flag-management`). Its sibling `newcodex3-36-feature-flag-management-net` implements the same API in ASP.NET Core.

## What is inside

| Path | What it is | Status |
| --- | --- | --- |
| `server/src/index.ts` | The whole Express API in 42 lines: list flags, update `enabled`/`rollout`, and `POST /sdk/evaluate` with SHA-256 bucketing | Runs. In-memory |
| `server/prisma/schema.prisma` | `Environment`, `Flag` (unique per environment + key), hashed `SdkKey`, `AuditEvent` | Design only |
| `server/prisma/seed.ts` | A constant listing demo environments and flags | Writes nothing |
| `client/src/App.tsx` | Flag console mock with rollout bars | Hardcoded; does not call the API |
| `docs/upskill.md` | Code trace, bucketing measurements, evaluation-order contract, exercises, review findings | Start here |

What works (verified): bucketing is deterministic, independent per flag, and monotonic when the rollout is raised. A disabled flag is off for everyone (kill switch). Targeting rules override the rollout.

Not implemented: SDK keys, environment-aware lookup (evaluation matches on key alone), audit events, rule operators other than equality (`op` is ignored), variants, flag creation, and any authentication.

## Running it

The app needs the parent monorepo (the `tsconfig.json` files extend `../../../tsconfig.base.json`). Inferred and not run:

```bash
npm install
npm run dev -w @learning/feature-flag-management-server   # API on port 4036
npm run dev -w @learning/feature-flag-management-client   # Vite UI
```

## Worth knowing first

The .NET twin hashes the same input but reads a different slice of the digest. For the same user and flag, the two stacks agree on the bucket only about 1% of the time (computed in Node from both formulas). The upskill guide turns this into an exercise on cross-language test vectors.

See [docs/upskill.md](docs/upskill.md).
