# Stream A: Platform upgrade — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Get the deploy onto Node ≥ 24.15.0, Nuxt 4.7, nuxt-auth-utils 0.6.4 and SimpleWebAuthn 14.2, without changing passkey behaviour.

**Architecture:** Three tasks that ship in order, one commit each:
1. A Node bump through a pinned nixpkgs archive.
2. `npx nuxt upgrade --dedupe`.
3. The module upgrade, with nuxt-auth-utils' session-secret migration and a pinned WebAuthn algorithm list.

No new features. The existing unit and e2e suites are the regression net.

**Tech Stack:** Nuxt 4, nuxt-auth-utils, @simplewebauthn/server and /browser, nixpacks (Coolify), npm 11.16.0, Vitest, Playwright.

**Spec:** `docs/specs/2026-12-12-passkey-algorithm-upgrade.md` §2 (Stream A). Read §2.2 for the upgrade method.

## Global Constraints

- Branch `andy/stream-a-platform-upgrade`, off `main`. One commit per task. Never push.
- Commit message trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Installs:
  - Use `npm install <pkg>@<ver> --force`. Never use `--legacy-peer-deps`.
  - After every install, check `git diff --stat package-lock.json` for unexpected removals.
- After every task, prove the lock installs with the deploy's npm: `rm -rf node_modules && npx -y npm@11.16.0 ci`.
- Gate after every task: `npm run test`, `npm run typecheck`, `npm run build`, `npm run test:e2e`.
- **Do not touch Stream D.** No algorithm-list changes beyond pinning v11's default `[-8, -7, -257]`.
- Don't upgrade other modules (`@nuxt/ui`, `nuxt-security`, `@nuxt/test-utils`, `@nuxtjs/device`, `@nuxt/devtools`) unless a gate fails without it. If one is needed, record why in the commit message.

## Review Focus

1. **Session cookie after A3.** Signing up or in must still set `unfare-session`. The e2e global setup waits for that exact cookie name.
2. **Force-logout after A2.** Nuxt 4.7 installs `globalThis.$fetch` on the client only when it's used. `api-auth-guard.client.ts` replaces it, so `session-expiry.auth.spec.ts` must still pass. If it doesn't, set `experimental.globalFetch: true`.
3. **Error statuses from WebAuthn handlers after A3.** Invalid invite and missing credential must still return 400, with the message reaching the toast.
4. **Lockfile vs the deploy's npm.** `npx -y npm@11.16.0 ci` must pass on a clean `node_modules`.
5. **Registration algorithms.** Nothing in A may change which algorithms the browser is offered: `pubKeyCredParams` stays `[-8, -7, -257]`.

---

### Task 1 (A1): Node ≥ 24.15.0 in the deploy

**Files:**
- Modify: `nixpacks.toml` (`[phases.setup]`)
- Modify: `Dockerfile` (`ARG NODE_VERSION`)
- Create: `server/plugins/log-runtime.ts`

**Interfaces:** none consumed or produced.

- [ ] **Step 1:** In `[phases.setup]`, add `nixpkgsArchive = 'd80303f81960ce9fb2a936d5346dc2d84b847b6f'`. That's the `nixos-26.05` head on 2026-12-11, where `nodejs_24` is 24.22.3. `openssl`, `sqlite`, `minio-client`, `gcc-unwrapped`, `libuuid` and `libGL` all exist on 26.05.
- [ ] **Step 2:** `Dockerfile`: change `ARG NODE_VERSION=22` to `24`, to match `engines.node`. The CI Docker build uses it, and Nuxt ≥ 4.6 needs Node 22 ≥ 22.22.3 anyway.
- [ ] **Step 3:** `server/plugins/log-runtime.ts` is a Nitro plugin that logs `process.version` once at startup through `consola`.
- [ ] **Step 4:** Run `nixpacks plan .`. Expected: the setup phase shows `nixpkgsArchive` with that SHA and `nodejs_24`.
- [ ] **Step 5:** Run the gate. The `npm ci` check isn't needed: the lock is unchanged.
- [ ] **Step 6:** If Docker is running, run `nixpacks build . --name unfaresf-a1` and then `docker run --rm unfaresf-a1 node -v`. Expected: `v24.22.3`. If Docker isn't running, note it as unverified.
- [ ] **Step 7:** Commit `build: pin nixpkgs 26.05 for Node 24.22 in nixpacks deploy`.

`.node-version` stays at 24.18.0. nodenv's node-build list here tops out at 24.21.0, and 24.18.0 already meets the floor. Bump it once node-build has 24.22.3.

### Task 2 (A2): Nuxt 4.4.8 → 4.7.x

**Files:** `package.json`, `package-lock.json`, plus whatever the gate forces (expected: none).

- [ ] **Step 1:** Run `npx nuxt upgrade --dedupe --channel v4`. If it fails with `ERESOLVE`, re-run with `npm_config_force=true npx nuxt upgrade --dedupe --channel v4`.
- [ ] **Step 2:** Check that `package.json` has `nuxt` at `^4.7.x` (or as written) and no other range changed. Check that `git diff --stat package-lock.json` shows no surprise mass removals (the pruned vite 8 / rolldown tree).
- [ ] **Step 3:** Run `npm ls vue nuxt`. Expected: `vue ≥ 3.5.46`, so there's no `NUXT_B7042` warning.
- [ ] **Step 4:** Run `rm -rf node_modules && npx -y npm@11.16.0 ci`. Expected: it passes.
- [ ] **Step 5:** Run the gate. `session-expiry.auth.spec.ts` must pass (Review Focus 2). Record any new `NUXT_B4025` warnings from the build.
- [ ] **Step 6:** Commit `chore: upgrade nuxt to 4.7 via nuxt upgrade --dedupe`.

### Task 3 (A3): nuxt-auth-utils 0.6.4 + SimpleWebAuthn 14.2

**Files:**
- Modify: `package.json`, `package-lock.json`
- Modify: `nuxt.config.ts` (`runtimeConfig.session`)
- Modify: `.env.example`, `.env.e2e`, `.env.test` (tracked), and `.env` (local, untracked)
- Modify: `server/api/webauthn/register.post.ts`, `server/api/webauthn/authenticate.post.ts`
- Test: existing e2e (`test/e2e/*.auth.spec.ts`, `global-setup.ts`), plus `test/unit/webauthn-register-options.test.ts` (new)

**Interfaces:**
- Produces: `LEGACY_SUPPORTED_ALGORITHM_IDS = [-8, -7, -257]`, exported from `server/utils/webauthn.ts`. Stream D later replaces it.

- [ ] **Step 1:** Run `npm install -D nuxt-auth-utils@0.6.4 --force` and `npm install @simplewebauthn/server@^14.2.0 @simplewebauthn/browser@^14.2.0 --force`. Check the lock diff.
- [ ] **Step 2: Session secret.** Make these changes:
  - Remove `session.password` from `nuxt.config.ts`, and keep `name` and `maxAge`.
  - Add `NUXT_APP_SECRET`, a random value of at least 32 characters, to `.env.e2e`, `.env.test` and `.env.example` (placeholder), and to local `.env`. Remove `NUXT_SESSION_PASSWORD` from all of them.
  - Don't print the values.
- [ ] **Step 3: Write the failing test** `test/unit/webauthn-register-options.test.ts`. It asserts `LEGACY_SUPPORTED_ALGORITHM_IDS` deep-equals `[-8, -7, -257]`.
- [ ] **Step 4: Implement.**
  - Create `server/utils/webauthn.ts` with the constant.
  - In `register.post.ts`, add `getOptions: () => ({ supportedAlgorithmIDs: LEGACY_SUPPORTED_ALGORITHM_IDS })`.
  - Change `createError({ statusCode, message })` to `createError({ status, message })` in both WebAuthn handlers (7 sites), per the "Migrate from v0.5" guide.
  - Fix whatever type errors the 0.6 callback types (`RequestEvent`, `NuxtError`) raise.
- [ ] **Step 5:** Run `npx vitest run test/unit/webauthn-register-options.test.ts`. Expected: PASS.
- [ ] **Step 6:** Run `rm -rf node_modules && npx -y npm@11.16.0 ci`, then the full gate. The e2e tests must show sign-up and sign-in working, `unfare-session` being set, and invalid-invite errors still surfacing (Review Focus 1, 3 and 5).
- [ ] **Step 7:** Commit `chore: upgrade nuxt-auth-utils to 0.6.4 and simplewebauthn to 14.2`. The body notes that `NUXT_APP_SECRET` must be set in Coolify before deploying, and that all users will be logged out once.

### Deploy order (for Andy)

1. Deploy Task 1 alone. Check the startup log shows Node v24.22.3, and that a DB backup runs.
2. Set `NUXT_APP_SECRET` in Coolify (at least 32 characters).
3. Deploy Tasks 2 and 3. Expect everyone to be signed out once.
