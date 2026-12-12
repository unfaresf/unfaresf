# Passkey hardening: work streams

**Status:** Draft for review (rev 2)
**Date:** 2026-12-12
**Change from rev 1:** the work is split into four streams. The passkey algorithm upgrade (D) now runs last, after the platform upgrade (A), multiple passkeys (B) and the invite fix (C).
**Next step after approval:** each stream gets its own task-by-task implementation plan in `docs/superpowers/plans/` when it starts.

---

## 1. Work streams

| Stream | Goal | Depends on | Main files |
|---|---|---|---|
| **A. Platform upgrade** | Node ≥ 24.15.0 in the deploy; Nuxt 4.7; nuxt-auth-utils 0.6; SimpleWebAuthn 14. No change in passkey behaviour. | — | `nixpacks.toml`, `package.json`/lock, `nuxt.config.ts`, env vars, `server/api/webauthn/*` |
| **B. Multiple passkeys + key-type tracking** | Users can add, name and remove passkeys on several devices. The app records each key's type. | A | DB schema/migration, `server/api/webauthn/*`, new `/api/me/passkeys`, new account page, admin users table |
| **C. Invite fix** | Invites are marked used after sign-up. | — | `server/api/webauthn/register.post.ts` (one statement) |
| **D. Move passkeys off P-256** | Ask for ML-DSA first, prompt legacy users to upgrade, track until no legacy keys remain. | A, B, C | See §5 |

**Order:**
1. **C** can start now. It's the smallest, and a session card ("Fix sign-up invites never being marked used") is already proposed.
2. **A** can start now, in parallel with C. Merge C first: both touch `register.post.ts`, and C's change is one line.
3. **B** starts after A is merged. B changes the same WebAuthn handlers that A migrates to the nuxt-auth-utils 0.6 API, and B uses SimpleWebAuthn 14's `sendSignal`.
4. **D** comes last.

---

## 2. Stream A: Platform upgrade

### 2.1 Why the versions are tied together

- ML-DSA verification needs **SimpleWebAuthn v14** (you're on v11). [S10, S11]
- The nuxt-auth-utils versions that accept SimpleWebAuthn 14 are **0.6.3+**. 0.5.34 stops at v13. [L2, S13]
- nuxt-auth-utils 0.6.x needs **Nuxt ≥ 4.6** (`@nuxt/kit ^4.6.0`). [L2, S22]
- Nuxt 4.6.0+ and nuxt-auth-utils 0.6.x both declare **Node `^22.22.3 || ^24.15.0 || >=26.0.0`**. On Node 24, Nuxt 4.5.0 needed only `^24.11.0`. [L2]
- The Coolify build ran **npm 11.6.1** in July 2026. That's the npm bundled with Node 24.10.0, so the build most likely ran **Node 24.10.0**, which is below the floor. A1 confirms this. [L5]
- Locally you run Node 24.18.0 (`.node-version`) and npm 11.16.0, which matches the `npx -y npm@11.16.0 ci` pin in `nixpacks.toml`. [L1]

### 2.2 Upgrade method: `nuxt upgrade`, then modules one at a time

**What `npx nuxt upgrade` does** (read from the installed CLI source):
1. It detects npm from `package-lock.json`. [L1]
2. It runs `npm install -D nuxt@<latest>` (nuxt is a devDependency here). It also adds `@nuxt/kit`, `@nuxt/schema` or a builder package, but only if they're direct dependencies. Here that's just `nuxt`. [L1]
3. With `--dedupe` it then runs `npm dedupe`. With neither flag it asks you which to do. [L1, S25]
4. With `--force`, the docs say it recreates the lockfile and `node_modules` [S25]. The installed code (nypm 0.6.8) actually only deletes `package-lock.json` and runs `npm install` again [L1]. If you pass both flags, `--force` wins.
5. It removes the build cache. [S25]

Nuxt's recommendation for 4.6 and 4.7 is **`npx nuxt upgrade --dedupe`**. The 4.7 post says that refreshes the lockfile, pulls in the latest dependencies Nuxt relies on (Vue included), and brings in Nuxt CLI 4.1. [S23, S24]

**What it doesn't do:** it doesn't upgrade Nuxt modules (nuxt-auth-utils, @nuxt/ui, nuxt-security, …) or other libraries. Each of those needs its own step.

**npm caveat:** both steps call plain `npm install` / `npm dedupe` without `--force`. This repo has needed `npm install --force` (not `--legacy-peer-deps`) to get past peer-dependency conflicts. [L5] If either step stops with `ERESOLVE`, re-run with `npm_config_force=true` set. nypm passes the environment through, so that should reach both steps, but **this is untested.**

**Procedure.** Use one branch, with one commit and the full gate after each step:
1. `npx nuxt upgrade --dedupe`. This bumps only `nuxt` in `package.json`, but it also updates Vue and Nuxt's other dependencies in the lockfile. Modules don't change. [S24]
2. Prove the lock installs with the deploy's npm: `rm -rf node_modules && npx -y npm@11.16.0 ci`. [L5]
3. Gate: `npm run test`, `npm run typecheck`, `npm run build`, `npm run test:e2e`.
4. Upgrade the modules that Stream B/D need (A3), one package group per commit, using `npm install <pkg>@<ver> --force`. Repeat steps 2–3 after each.
5. Don't touch other modules unless something forces it (see §2.3).

### 2.3 Version map

| Package | Installed | Latest | Constraint | In A? |
|---|---|---|---|---|
| `nuxt` | 4.4.8 | 4.7.1 | Node ^24.15.0 from 4.6.0 | **Yes** (via `nuxt upgrade`) |
| `nuxt-auth-utils` | 0.5.29 | 0.6.4 | Nuxt ≥ 4.6; Node ^24.15.0; session secret change (§2.4 A3) | **Yes** |
| `@simplewebauthn/server` + `/browser` | 11.0.0 | 14.2.0 | Node ≥ 22 | **Yes** |
| `@nuxt/ui` | 4.9.0 | 4.13.2 | Node ^20.19 or ≥ 22.12 | Only if needed |
| `nuxt-security` | 2.6.0 | 2.7.0 | Node ≥ 24 | Only if needed |
| `nuxt-authorization` | 0.3.5 | 0.3.5 | `@nuxt/kit ^3.17.7` | No change |
| `nuxt-cron` | 1.8.0 | 1.8.0 | `@nuxt/kit ^3.15.0` | No change |
| `@nuxtjs/device` | 3.2.4 | 4.0.0 | major | No (later) |
| `@nuxt/test-utils` | 3.23.0 | 4.5.0 | 4.x peers on `vitest ^4.0.2` (4.5.0 also allows `^5.0.0`); installed vitest is 3.2.6 | No (later) |
| `@nuxt/devtools` | 4.0.0-alpha.7 | 4.3.0 | peer `vite ^8.1.5`; Nuxt 4.7 stops installing DevTools itself, and it's already a devDependency here [S24] | Only if needed |

Source: [L1, L2].

### 2.4 Tasks

**A1. Node ≥ 24.15.0 in the deploy (ship this alone first)**
- [ ] Confirm the current prod Node version (`node -v` in the Coolify container). [L5] suggests 24.10.0.
- [ ] Add a server startup log line with `process.version`. It'll help with every later deploy.
- [ ] nixpacks can only choose a Node *major* [S21]. To get a newer minor, set `nixpkgsArchive = '<commit>'` under `[phases.setup]` [S20]. Use a nixpkgs commit whose `nodejs_24` is ≥ 24.15.0, ideally 24.18.x to match `.node-version`.
- [ ] That archive applies to every `nixPkgs` in setup. Check that `openssl`, `minio-client`, `sqlite` and the npm overlay still build, and that DB backups still run.
- [ ] Node 24 stays on ABI 137, so the `better-sqlite3` prebuild still matches. [L5]
- [ ] Keep `npx -y npm@11.16.0 ci`.
- [ ] **Done when:** the deploy logs Node ≥ 24.15.0, the app is healthy, and a backup succeeds.

**A2. Nuxt 4.4.8 → 4.7.x via `npx nuxt upgrade --dedupe`** (procedure in §2.2)
- [ ] Watch for these 4.7 changes [S24]:
  - Nuxt now requires `vue ^3.5.46` and warns with `NUXT_B7042` otherwise. Installed Vue is 3.5.39, though `package.json` has `"vue": "latest"`. `nuxt upgrade --dedupe` updates it. [S24, L1]
  - **`globalThis.$fetch` is only installed on the client when something uses it.** `app/plugins/api-auth-guard.client.ts` replaces `globalThis.$fetch`, so check that the force-logout behaviour still works (`test/e2e/session-expiry.auth.spec.ts`). If it doesn't, set `experimental.globalFetch: true`.
  - New `NUXT_B4025` warnings for links to pages that don't exist.
- [ ] 4.7 also fixes three security advisories: two medium, and one low that affects only the dev server. [S24]
- [ ] **Done when:** all gates pass and the lock installs with npm 11.16.0.

**A3. nuxt-auth-utils 0.5.29 → 0.6.4 and SimpleWebAuthn 11 → 14.2.x**
- [ ] **Session secret:** 0.6 ignores `NUXT_SESSION_PASSWORD` and seals sessions with a secret derived from **`NUXT_APP_SECRET` (≥ 32 chars)**. [S22]
  - Set it in Coolify, `.env`, `.env.e2e`, `.env.test` and `.env.example`, and remove `session.password` from `nuxt.config.ts`. [L1]
  - **Every user is logged out once** when this deploys. [S22]
- [ ] **Cookie name:** 0.6's default cookie is `nuxt-auth-session` [S22], but the README still lists `name` as a session option (only `nuxt-session` is forbidden) [S26]. So `session.name: "unfare-session"` should keep working, along with the `unfare-session` check in `test/e2e/global-setup.ts` [L1]. Confirm it in e2e.
- [ ] **Session `maxAge`** now counts from the last write, and cookies over 4096 bytes cause a 500. [S26]
- [ ] **WebAuthn callbacks** now receive `RequestEvent` and `NuxtError` from `nuxt/server` [S22]. The "Migrate from v0.5" guide says to change `statusCode` to `status` in `createError()` calls [S26], so update the 7 `statusCode` uses in `server/api/webauthn/*` [L1].
- [ ] **SimpleWebAuthn breaking changes:**
  - v13 removed `@simplewebauthn/types`.
  - v14 needs Node ≥ 22.
  - v14.2 checks `crossOrigin`/`topOrigin` during registration. [S11]
  - The repo doesn't import `@simplewebauthn/types`. [L1]
- [ ] **Keep passkey behaviour unchanged.** From v14.2.0 the default algorithm list is ES384, EdDSA, ES256, RS256 (14.0–14.1: EdDSA, ES256, RS256), with ML-DSA-44 first on runtimes that support it. [S11, S12] Pin `supportedAlgorithmIDs` to v11's default `[-8, -7, -257]` via `getOptions` in `register.post.ts`. nuxt-auth-utils passes the same list to verification, so the pin covers both sides. [L1, S14] Stream D replaces this list.
- [ ] **Done when:** sign-up, sign-in and session-expiry e2e tests pass. Deploy at a time when a forced re-login is OK.

---

## 3. Stream B: Multiple passkeys per user + key-type tracking

**Today:** an existing user can't add a passkey. Sign-up's `validateUser` requires an unused invite and rejects existing usernames. [L1] Settings is admin-only (`middleware: ['admin']`), so self-service needs a new page. [L1]

### 3.1 Data
- [ ] Migration: add `name TEXT`, `alg INTEGER`, `aaguid TEXT`, `created_at INTEGER` and `last_used_at INTEGER` to `credentials`.
- [ ] Backfill `alg` by decoding every stored `public_key`. This was tested on the local dev DB with `decodeCredentialPublicKey` + `cose.COSEKEYS.alg`; all rows came back as -7 (ES256). [L3] The other new columns stay NULL for existing rows.

### 3.2 Server
- [ ] `shared/utils/passkey-algorithms.ts` with two functions:
  - `algFromPublicKey(publicKey: string): number`
  - `algorithmLabel(alg: number): string`, e.g. `-7` → "ES256 (P-256)", `-48` → "ML-DSA-44"
- [ ] Sign-up (`register.post.ts`): add `storeChallenge`/`getChallenge` so registration stops using an empty challenge. Without `storeChallenge`, nuxt-auth-utils sets `challenge = ''` [L1, S14]; v0.6.4's docs now store challenges and warn about replay [S13]. Save `alg`, `aaguid` and `created_at`.
- [ ] Sign-in (`authenticate.post.ts`): update `last_used_at`, and put the credential id in the session's server-only `secure` data. That lets the UI mark "this device", and Stream D uses it.
- [ ] `POST /api/webauthn/add` (`defineWebAuthnRegisterEventHandler`):
  - A session is required; `validateUser` returns the session user.
  - `excludeCredentials` lists the user's existing credential ids, so a passkey manager that already holds one won't make a duplicate. [S16, S17]
  - Store and check challenges.
  - `onSuccess` inserts the credential with `alg`, `aaguid` and `created_at`.
- [ ] Endpoints for the signed-in user's own passkeys:
  - `GET /api/me/passkeys`
  - `PATCH /api/me/passkeys/[id]` (rename)
  - `DELETE /api/me/passkeys/[id]`, which returns **409 when it's the user's last passkey**
- [ ] New ability `manageOwnPasskeys` for any signed-in user, in `shared/utils/abilities.ts`.
- [ ] `GET /api/users` (admin): add each user's passkey count and algorithms.

### 3.3 UI
- [ ] `app/pages/account.vue` ("Your passkeys"), linked from the nav for signed-in users:
  - A list showing name, type, created, last used, and a "this device" marker.
  - **Add passkey**, **Rename** and **Remove** buttons. Remove asks for confirmation and is disabled for the last passkey.
  - A nudge to add a second passkey on another device when the user has only one.
- [ ] After a remove, call `sendSignal({ signalName: 'unknownCredential', rpID, credentialID })` [S19] so the passkey manager hides that key. It's best effort, wrapped in try/catch, because it throws in browsers without the Signal API [S27].
- [ ] Admin users table (Settings): a "Passkeys" column with the count and types.
- [ ] Optional: show the provider name from the AAGUID. SimpleWebAuthn 14.1 adds a `ConvenienceMetadataService` [S11]; check what it provides.

### 3.4 Tests
- [ ] Unit: `algFromPublicKey` with an ES256 fixture, `algorithmLabel`, and the last-passkey guard.
- [ ] E2E:
  - Add a second passkey through a second CDP virtual authenticator.
  - Sign in with each passkey.
  - Rename one, then remove one.
  - Removing the last passkey is refused.

---

## 4. Stream C: Invite fix

**The bug:** `register.post.ts` runs `updateInvte.run(1, userId)` against `UPDATE invites SET used = ? WHERE id = ?`. That passes the *user* id where the SQL expects the invite id. `invites.id` is a text UUID, so the update never matches. Invites are never marked used, and one link can create several accounts within its 24 hours. [L1]

- [ ] Mark `user.inviteId` as used, and skip that when the root `signUpKey` was used.
- [ ] Fix the prepared statement's parameter type (it should take a string id).
- [ ] Rename `updateInvte` to `updateInvite`.
- [ ] Test: a second sign-up with the same invite is rejected with "Invalid invite".
- [ ] Proposed as its own session ("Fix sign-up invites never being marked used").

---

## 5. Stream D: Move passkeys off P-256 (last)

Builds on A (libraries and Node that can verify ML-DSA), B (algorithm tracking, the add-passkey endpoint, the account page and the session's credential id) and C.

### 5.1 Decisions (from Q&A, 2026-12-12)
1. **"Upgraded"** means the key is ML-DSA, P-384/P-521 or RSA. P-256 and Ed25519 are legacy. Dashboards still show post-quantum and interim separately.
2. **Prompting:** right after a sign-in with a legacy passkey, show an upgrade step. If the new key is still legacy, discard it and don't ask again for **30 days**.
3. **Sunset:** track now and choose a cutoff later. This project locks nobody out.
4. **ML-DSA level:** ML-DSA-44 first (the library default).

### 5.2 Decisions to confirm before D starts
1. **The old passkey after a successful upgrade.**
   - *Recommended:* soft-retire it (`replaced_at`). Sign-in with it then fails with "This passkey was replaced." An admin can restore it for 30 days, and a cron job deletes it after that.
   - Why: the new key may live in a different manager than the old one. B lowers this risk, because users can keep passkeys on several devices.
2. **"Not now" or cancelling** the prompt also snoozes for 30 days.
3. **RSA at any size counts as upgraded, or only ≥ 3072 bits?**
   - Valsorda recommends RSA 3072 (or P-384), and RSA 2048 only if that's not an option. [S2]
   - One project reports, without testing, that Windows Hello will choose RS256 when it's listed first. RS256 can't request a key size. [S9]
4. **P-521** isn't flagged by the advisory, but CNSA has historically allowed only P-384. [S3] The plan counts it as upgraded.

### 5.3 Tasks
**D1. Algorithm list and buckets**
- [ ] `PASSKEY_ALGORITHMS` in the order of §6.2, with ML-DSA included only when `SettingsService.runtimeSupportsPQC()` is true. [S10, S12]
- [ ] `algorithmBucket(alg)` returns `'post-quantum' | 'interim' | 'legacy'`. Unknown algorithms count as legacy.
- [ ] Replace A3's pinned list in sign-up and in B's add endpoint.
- [ ] Check that nuxt-security's request size limit allows ML-DSA-87 attestations.
- [ ] Add an ML-DSA e2e test if the CDP virtual authenticator supports it. Corbado reports Chrome 157 DevTools does. [S6]

**D2. Tracking**
- [ ] Admin summary by bucket, plus a bucket badge per user.
- [ ] **Done means:** `SELECT COUNT(*) FROM credentials WHERE replaced_at IS NULL AND alg IN (<legacy>)` returns 0.
- [ ] List dormant users (no sign-in in 90+ days) separately. They'll never see the prompt.

**D3. Upgrade at sign-in**
- [ ] Migration: add `users.passkey_upgrade_snoozed_until` and `credentials.replaced_at`.
- [ ] Sign-in sets `passkeyUpgradeDue` when the credential used is legacy and the user isn't snoozed. `sign-in.vue` then routes to `/passkey-upgrade?redirect=…`.
- [ ] Upgrade endpoint: B's add flow plus a strength check. Use a **fresh random user handle**. Don't put the old key in `excludeCredentials`. (§6.4 explains both.)
  - **Legacy result:** don't store the key, return 422 `{ credentialId }`, and snooze for 30 days. The client sends `unknownCredential` for the discarded key.
  - **Stronger result:** in one transaction, insert the new key and set `replaced_at` on the key used to sign in.
- [ ] "Not now" and cancel go through a snooze endpoint.
- [ ] Add an "Upgrade" button on the account page next to legacy passkeys.

**D4. Cleanup and recovery**
- [ ] Sign-in rejects keys with `replaced_at` set.
- [ ] A cron job (`nuxt-cron`) hard-deletes keys replaced more than 30 days ago.
- [ ] Admins can restore a replaced key within the 30 days.
- [ ] Admins can issue a **re-enrollment link** (one-time, 24 hours) for a user with no working passkey.
- [ ] When sign-in fails with "Credential not found", the client sends `unknownCredential` for that key.

**D5. Sunset (later)**
- Start once Apple, Google and Microsoft ship ML-DSA passkeys, or once the D2 count is small enough to handle by hand.
- Set a cutoff env var and show a warning banner before it.
- After the cutoff, legacy algorithms are rejected at sign-in, and users without a strong passkey get a re-enrollment link.

---

## 6. Research findings (basis for Stream D)

### 6.1 What happened
| Claim | Status | Source |
|---|---|---|
| Anthropic and OpenAI separately found weaknesses in "some of the cryptography that protects the internet," reported them to the US government, and say they are not an immediate threat. Algorithms and methods aren't disclosed. | Confirmed (primary) | S1 |
| The findings "do not affect NIST's post-quantum standards." | Confirmed (primary) | S1 |
| The NSA advisory (Dec 2026) has operators flag "elliptic curves other than P-384 or P-521 for ECDH or ECDSA, EdDSA." P-256 falls under that wording but isn't named. | Confirmed via quotes | S2, S3 |
| Valsorda: 256-bit curves (P-256 *and* Curve25519/Ed25519) "are likely broken or significantly weaker than we thought." RSA/P-384 are "a stopgap." Move to ML-DSA/ML-KEM. | Expert inference | S2 |
| No public attack on P-256 has been published. | Confirmed | S3, S18 |
| Chrome stops trusting P-256 **CA keys** (TLS) from 2027-03-15. Google doesn't call P-256 broken, and the post doesn't mention passkeys. | Confirmed (primary) | S5 |

- **Main risk for passkeys: "harvest now, forge later."** Someone who has a user's public key may be able to derive the private key and forge sign-ins. [S6, S8]
- **Where public keys live:** the `credentials` table and any logged registration responses [S6], plus your DB backups [L1].
- **Ed25519 doesn't help:** it's a 256-bit curve too. [S2, S3]
- **Your TLS chain is all RSA**, so Chrome's change doesn't affect it. [L4]

### 6.2 Algorithm preference list (`pubKeyCredParams` order)
| Rank | COSE | Algorithm | Bucket | Note |
|---|---|---|---|---|
| 1 | -48 | ML-DSA-44 | Post-quantum | SimpleWebAuthn v14's first default [S10, S12] |
| 2 | -49 | ML-DSA-65 | Post-quantum | |
| 3 | -50 | ML-DSA-87 | Post-quantum | CNSA 2.0 level [S2] |
| 4 | -35 | ES384 (P-384) | Interim | Accepted by the NSA [S3] |
| 5 | -36 | ES512 (P-521) | Interim | See §5.2 item 4 |
| 6 | -257 | RS256 (RSA) | Interim | See §5.2 item 3 |
| 7 | -7 | ES256 (P-256) | Legacy | Must stay: dropping it "would lock out almost all users today" [S6] |
| 8 | -8 | EdDSA (Ed25519) | Legacy | Compatibility only |

- **Authenticators use the first algorithm in the list they support,** with no error when they skip one. The server has to check what it actually got. [S6, S9]
- **Sizes:** an ML-DSA-44 public key is 1,312 B and a signature 2,420 B; ML-DSA-87 is 2,592 B and 4,627 B. A P-256 key is 64 B. [S6, S10] `public_key` is base64url `TEXT`, so it needs no change. [L1]

### 6.3 Who can create ML-DSA passkeys today
| Provider | ML-DSA | Note | Source |
|---|---|---|---|
| 1Password desktop ≥ 8.12.44 | Yes | Not on iOS or the native macOS autofill extension [S7]. Existing passkeys aren't converted [S6]. | S6, S7 |
| Apple / iCloud Keychain | Not announced | Safari 27 returned ES256 for an ML-DSA-only request | S6 |
| Google Password Manager, Windows Hello, Bitwarden, Dashlane, Samsung Pass | Not announced | | S6 |
| YubiKey | No | Current firmware can't be updated; a PQC beta exists for testing only | S6 |
| Certified FIDO authenticators | None yet | One uncertified key, CanoKey Canary, is listed | S6, S8 |

In-place upgrade proposals exist on W3C issue #2417: Microsoft's "Algorithm policy" and Google's "Algorithm upgrade" explainers. Both are still proposals. [S6]

### 6.4 Can the upgrade happen automatically at sign-in?
**Partly.** The app can start it automatically, but the user approves one extra passkey prompt.

| Mechanism | Usable? | Why |
|---|---|---|
| Conditional create (`useAutoRegister`) | No | Works only right after a *password* sign-in. Chrome's docs: "Upgrade from passwordless sign-ins is not supported." [S16, S19] |
| Normal create right after sign-in | Yes | Started from a button on an upgrade screen |
| `signalUnknownCredential` (`sendSignal`) | Best effort | Chrome/Edge 132+. Chrome's table lists Safari 26, though its text says Safari hasn't implemented it. Not in Firefox [S15]. A resolved promise doesn't mean it worked [S17, S19]. |
| `signalAllAcceptedCredentials` | Not now | Keyed by user handle [S15, S17]. Handles are random per registration and not stored [S12, S14]. |

- **Use a fresh random user handle for the upgrade.** Creating a key with the *same* handle on the same authenticator overwrites the old key before the server sees anything. If the new key then came back as P-256 and was discarded, the user would be locked out. [S17]
- **Don't put the old key in `excludeCredentials`.** That would stop the same manager from creating the replacement. [S16, S17]

---

## 7. Risks

| Risk | Stream | Mitigation |
|---|---|---|
| New nixpkgs archive changes other packages (openssl, minio-client, sqlite) | A1 | Ship A1 alone; check backups and startup |
| `nuxt upgrade` hits npm peer conflicts (`ERESOLVE`) | A2 | Retry with `npm_config_force=true` (untested); otherwise do the Nuxt bump by hand with `--force` |
| A lock written by a newer npm breaks the deploy's `npm ci` | A2/A3 | Validate with `npx -y npm@11.16.0 ci` before every push [L5] |
| The auth-guard plugin stops working under 4.7's lazy `globalThis.$fetch` | A2 | Run the session-expiry e2e test; fall back to `experimental.globalFetch: true` [S24] |
| Everyone is logged out by the switch to `NUXT_APP_SECRET` | A3 | Expected [S22]; pick a quiet time to deploy |
| A user removes their only passkey | B | Server refuses with 409; UI disables the button |
| Upgrade prompt produces another P-256 key (most providers today) | D | Discard it, hide it with `unknownCredential`, snooze for 30 days |
| New key lands in a manager the user's other devices lack | D | Soft-retire, admin restore, re-enrollment link; B's extra passkeys |

## 8. To verify during the work
1. Prod Node version (A1).
2. Whether `nuxt upgrade` needs `npm_config_force=true` here (A2).
3. That `session.name: "unfare-session"` still works on nuxt-auth-utils 0.6. The README says it should. (A3)
4. What SimpleWebAuthn's `ConvenienceMetadataService` provides for AAGUID names (B).
5. Whether the CDP virtual authenticator can create ML-DSA keys (D1).
6. How iCloud Keychain, GPM and 1Password show a second passkey for the same site and username (D3).
7. Which algorithm and RSA key size Windows Hello uses when RS256 comes before ES256 (§5.2 item 3).

## 9. Out of scope
- **TLS key exchange.** Valsorda ranks moving to ML-KEM hybrid key exchange as the top priority, ahead of authentication. That's a separate Traefik/Coolify check. [S2]
- **Major bumps of other packages** (`@nuxt/test-utils` 4 with vitest 4, `@nuxtjs/device` 4) wait for a later round.

---

## Appendix A: Source map

| ID | Source |
|---|---|
| S1 | Anthropic & OpenAI, "Joint statement…", 2026-12-05. https://www.anthropic.com/news/joint-statement-cryptography |
| S2 | Filippo Valsorda, "What to Make of the NSA Advisory", 2026-12-02. https://words.filippo.io/nsa-advisory/ |
| S3 | PQC Security, "The NSA's December 2026 Post-Quantum Advisory…". https://pqc-security.org/articles/nsa-december-2026-post-quantum-advisory-elliptic-curves |
| S4 | CSO Online, 2026-12-03. https://www.csoonline.com/article/4256210/nsa-urges-immediate-post-quantum-shift-after-ai-labs-report-cryptography-breakthroughs.html |
| S5 | Google, "Keeping HTTPS connections safe in Chrome", 2026-12-03 (updated 12-11). https://blog.google/security/keeping-https-connections-safe-in-chrome/ |
| S6 | Corbado, "Are passkeys quantum safe?", modified 2026-12-09. https://www.corbado.com/blog/are-passkeys-quantum-safe |
| S7 | 1Password, "Launching post-quantum safe passkeys", 2026-10-20. https://1password.com/blog/post-quantum-passkeys |
| S8 | [PQ]probe, "Passkeys Replace a Quantum-Safe Hash With a P-256 Key", 2026-10-23. https://pqprobe.com/blog/passkeys-p256-key |
| S9 | stat.ink issue #2215, 2026-12-07. https://github.com/fetus-hina/stat.ink/issues/2215 |
| S10 | SimpleWebAuthn, "PQC ML-DSA Support". https://simplewebauthn.dev/docs/advanced/server/pqc-ml-dsa-support |
| S11 | SimpleWebAuthn CHANGELOG. https://github.com/MasterKale/SimpleWebAuthn/blob/master/CHANGELOG.md |
| S12 | SimpleWebAuthn source, `generateRegistrationOptions.ts` (master) |
| S13 | nuxt-auth-utils releases. https://github.com/atinux/nuxt-auth-utils/releases |
| S14 | nuxt-auth-utils source (main): `register.ts`, `composables/webauthn.ts` |
| S15 | Chrome for Developers, "Signal API". https://developer.chrome.com/docs/identity/webauthn-signal-api |
| S16 | Chrome for Developers, "Conditional Create". https://developer.chrome.com/docs/identity/webauthn-conditional-create |
| S17 | W3C Web Authentication Level 3. https://w3c.github.io/webauthn/ |
| S18 | postquantum.com, "256-Bit Elliptic Curves Broken? What to Do Next" (opinion), 2026-12-07 |
| S19 | SimpleWebAuthn browser docs (`sendSignal`, `useAutoRegister`). https://simplewebauthn.dev/docs/packages/browser |
| S20 | Nixpacks, configuration file reference (`nixpkgsArchive`). https://nixpacks.com/docs/configuration/file |
| S21 | Nixpacks, Node provider ("Only a major version can be specified"). https://nixpacks.com/docs/providers/node |
| S22 | nuxt-auth-utils PR #546 (v0.6.0 breaking changes), merged 2026-10-30. https://github.com/atinux/nuxt-auth-utils/pull/546 |
| S23 | Nuxt blog, "Nuxt 4.6". https://nuxt.com/blog/v4-6 |
| S24 | Nuxt blog, "Nuxt 4.7". https://nuxt.com/blog/v4-7 |
| S25 | Nuxt docs, `nuxt upgrade` command (via Context7). https://nuxt.com/docs/4.x/api/commands/upgrade |
| S26 | nuxt-auth-utils README, "Migrate from v0.5" and session options. https://github.com/atinux/nuxt-auth-utils#readme |
| S27 | SimpleWebAuthn source, `packages/browser/src/methods/sendSignal.ts` (master) |
| L1 | This repo: `server/api/webauthn/*`, `db/schema.ts`, `nuxt.config.ts`, `nixpacks.toml`, `.node-version`, `package.json`, `app/pages/settings.vue`, `test/e2e/global-setup.ts`, installed `@nuxt/cli` 3.36.1 `upgrade` source and its `nypm` |
| L2 | `npm view` output, 2026-12-12 (engines/deps/peers for nuxt 4.5.0–4.7.1, nuxt-auth-utils 0.5.34–0.6.4, @simplewebauthn/server, @nuxt/ui, nuxt-security, nuxt-authorization, nuxt-cron, @nuxtjs/device, @nuxt/test-utils, @nuxt/devtools) |
| L3 | Read-only decode of `db/data/local-blue.db` credentials, 2026-12-12 |
| L4 | `openssl s_client -connect unfaresf.org:443 -showcerts`, 2026-12-12 |
| L5 | Notes from the July 2026 deploy investigation: Coolify build ran Node 24.10.0 / npm 11.6.1; `npx npm@11.16.0 ci` fix; `npm install --force` rule; Node 24 = ABI 137 prebuild constraint |

## Appendix B: Claims removed or corrected after source verification (rev 1)

| Draft claim | Problem | Now |
|---|---|---|
| Windows Hello's RSA passkeys are 2048-bit | S9's RSA-2048 count is stat.ink's own data and identifies no authenticator. S9 also says RS256 can't request a key size. | Removed; to-verify item §8.7 |
| "The risk is not harvest-now-decrypt-later" | Overstated: S6 and S8 also describe decrypt-later routes | Now "harvest now, forge later" |
| Public keys are in DB backups [S6, S8] | Not in either source | Re-tagged [L1] |
| 1Password is "the only shipping provider" | S6 says "first"/"one major" and lists CanoKey Canary | Reworded |
| "Existing passkeys are not converted" [S7] | That sentence is in S6 | Re-attributed |
| P-521 "NSA-acceptable" | CNSA has historically allowed only P-384 | Reworded |
| Signal API in Safari 26 | Chrome's page contradicts itself | Both noted |
| Valsorda's bar is RSA 3072 | He also allows RSA 2048 when needed | Full position given |
| Prod needs Node ≥ 24.7.0 | nuxt-auth-utils 0.6 / Nuxt 4.6+ need ≥ 24.15.0 | Corrected |
| `sendSignal('unknownCredential', id)` | The API takes one options object | Corrected |

Rev 2 claims were checked the same way. Corrected: the July build's Node version (inferred from its npm version); what `nuxt upgrade --force` actually deletes; the test-utils peer range; that only the low advisory is dev-only; the `statusCode` → `status` instruction (it comes from the README, not the PR); that ES384 has only been in the v14 default list since 14.2.0; the source for the empty-challenge claim; the source for `sendSignal` throwing. Also: "`nuxt upgrade` changes Nuxt only" now says it refreshes Vue and Nuxt's other dependencies too, `.env.test` was added to A3, and §8.3 is narrowed per the README.
