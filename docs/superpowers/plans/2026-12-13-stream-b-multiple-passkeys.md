# Stream B: Multiple passkeys + key-type tracking — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Signed-in users can add, name and remove passkeys on several devices, and the app records each passkey's algorithm, provider AAGUID, creation time and last use.

**Architecture:** Two releases, because production applies migrations in a post-deploy hook *after* the new container passes its health check:
- **Release 1 (Tasks 1–2)** fixes the deploy's migrate script and adds the nullable columns, but no code reads them yet.
- **Release 2 (Tasks 3–8)** ships the code that uses those columns. It contains no migration.

DB logic lives in `server/utils/passkeys.ts`, where the unit suite can test it against the in-memory DB. Route handlers stay thin. The account page is built on `useLazyApiFetch` + `isAwaitingData`, and adds passkeys through nuxt-auth-utils' `useWebAuthn({ registerEndpoint })`.

**Tech Stack:** Nuxt 4.7, nuxt-auth-utils 0.6.4, @simplewebauthn/server and /browser 14.2, Drizzle (better-sqlite3), Vitest (nuxt env, `:memory:` DB with migrations applied in `test/test.setup.ts`), Playwright with CDP virtual authenticators.

**Spec:** `docs/specs/2026-12-12-passkey-algorithm-upgrade.md` §3 (Stream B). §5–6 describe Stream D, which this plan must not start.

## Global Constraints

- **Branches and order:**
  - Release 1: branch `andy/stream-b1-credential-columns` off `main`.
  - Release 2: branch `andy/stream-b2-multiple-passkeys` off `main`, cut only after both of these:
    - Release 1 is deployed and verified (Task 2, Step 6).
    - PR 252 (Stream C) is merged. It edits `register.post.ts`, which Task 4 changes.
- One commit per task. End each commit message with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Push and open PRs only when the user says so.
- **No new dependencies.** `@simplewebauthn/browser` 14.2 is already a dependency. If a lock change is unavoidable:
  - Install with `--force`, never `--legacy-peer-deps`.
  - Prove it with `rm -rf node_modules && npx -y npm@11.16.0 ci`.
- **Gate for every task:**
  - `npm test`.
  - `npm run typecheck`: main has 16 errors, all in `app/components/select/*.test.ts`. No new ones.
  - `npm run build`.
  - `npm run test:e2e`.
- **Registration algorithms stay `LEGACY_SUPPORTED_ALGORITHM_IDS` (`[-8, -7, -257]`) on every registration endpoint.** Changing them is Stream D.
- **Server rules:**
  - Every new `server/api` handler calls `authorizeRequest(event, …)`; `test/unit/authorize-request-drift.test.ts` enforces this.
  - Ownership checks follow `server/api/subscriptions/[id].delete.ts`: the handler looks up the owner and passes it to the ability.
- **App rules:**
  - App code fetches through `$api`, `useApiFetch` or `useLazyApiFetch`; the drift test bans bare `$fetch`/`useFetch`.
  - Loading states use `isAwaitingData(status)`.
  - No `header: ''` on `UTable` columns: both cause hydration mismatches (PR 251).
- **Release 2 must not contain a migration.**

## Review Focus

1. **Removing the last passkey from two tabs at once.** Each tab still sees two passkeys and removes a different one. The user must keep at least one. The guard is a single SQL statement; Task 5 tests the second removal is refused.
2. **Acting on someone else's passkey id** (rename or remove with another user's credential id) must change nothing and return 403. Task 5 tests this.
3. **`POST /api/webauthn/add` without a session, or with a `userName` that isn't the session's,** must store nothing (401 / 400). Task 6 tests both.
4. **Replaying a registration `attemptId`** must fail with "Challenge expired", because a challenge is deleted when it's read. Task 4 tests the helper.
5. **Passkeys created before Stream B** have NULL `name`, `aaguid`, `created_at` and `last_used_at`. They must still sign in, and the account page must render them with fallbacks. Task 5 tests the API side; Task 7's e2e flow renames and signs in with a NULLed row.

---

### Task 1 (Release 1): Make the deploy's `db:migrate` apply migrations

Since `88d3d01` ("update drizzle kit #234", 2026-07-19), `db:migrate` runs `drizzle-kit up`. That command only upgrades snapshot files and never opens the database (checked on a scratch copy). Production's post-deploy hook runs `npm run db:migrate`, so no migration has reached prod since then. None was written after July 2025, so nothing has broken yet.

**Files:**
- Modify: `package.json` (`scripts.db:migrate`)
- Create: `test/unit/package-scripts.test.ts`

**Interfaces:** none.

- [ ] **Step 1: Write the failing test** in `test/unit/package-scripts.test.ts`. Read `package.json` with `readFileSync`, then:

  ```ts
  it('db:migrate applies migrations (production runs it after every deploy)', () => {
    expect(pkg.scripts['db:migrate']).toBe('drizzle-kit migrate --config=drizzle.config.ts');
  });
  ```

- [ ] **Step 2:** Run `npx vitest run test/unit/package-scripts.test.ts`. Expected: FAIL, received `drizzle-kit up --config=drizzle.config.ts`.
- [ ] **Step 3:** Set `scripts.db:migrate` to `drizzle-kit migrate --config=drizzle.config.ts`.
- [ ] **Step 4:** Rerun the test. Expected: PASS. Then run the gate.
- [ ] **Step 5:** Commit `fix: make db:migrate apply migrations again`.

**Before Release 1 deploys, the user runs on prod:** `sqlite3 "$DB_FILE_NAME" "SELECT count(*), max(created_at) FROM __drizzle_migrations;"`. Expected: `21|1747087369906`, which is migration `0020_romantic_ironclad`. Drizzle applies every migration newer than the newest `created_at`. Any other result means prod's history differs from the repo, so stop and investigate before deploying. **Done 2026-12-13:** the user ran it and got the expected result.

### Task 2 (Release 1): Add the credential columns, read by nothing yet

**Files:**
- Modify: `db/schema.ts` (`credentials`)
- Create: `db/migrations/0021_*.sql` plus the matching `meta/` files (generated)
- Modify: `server/api/webauthn/authenticate.post.ts` (`getCredential`)
- Modify: `test/unit/schema.test.ts`

**Interfaces:**
- Produces the `credentials` columns, all nullable:

  | Column | Drizzle definition |
  |---|---|
  | `name` | `text()` |
  | `alg` | `integer()` |
  | `aaguid` | `text()` |
  | `created_at` | `integer('created_at', { mode: 'timestamp' })` |
  | `last_used_at` | `integer('last_used_at', { mode: 'timestamp' })` |

  None of them has a default: SQLite's `ADD COLUMN` rejects non-constant defaults such as `unixepoch()`.

- [ ] **Step 1: Write the failing test** in `test/unit/schema.test.ts`. Seed a user first, because `credentials.user_id` is a foreign key. Then:
  - Insert a credential through `DB.insert(credentials)` with only the legacy fields. Expect `name`, `alg`, `aaguid`, `createdAt` and `lastUsedAt` to read back `null`.
  - Insert one with `alg: -7`, `aaguid: 'adce0002-35bc-c60a-648b-0b25f1f05503'`, `name: 'Phone'` and a `createdAt` Date. Expect them back.
  - Clean up in `afterEach`.
- [ ] **Step 2:** Run it. Expected: FAIL. This is a TypeScript or Drizzle error about unknown columns.
- [ ] **Step 3:** Add the columns to `db/schema.ts`. Run `npm run db:generate` and check the SQL: five `ALTER TABLE credentials ADD ...` statements and nothing else.
- [ ] **Step 4:** In `authenticate.post.ts`, change `getCredential`'s `db.select().from(credentials)` to select explicit columns: `userId`, `id`, `publicKey`, `counter`, `backedUp` and `transports`. **Why:** the new container serves before the hook migrates. A `select()` of every schema column would fail with "no such column" in that window, and sign-in would break.
- [ ] **Step 5:** Rerun the test. Expected: PASS. Then run the gate; e2e sign-up and sign-in must still pass.
- [ ] **Step 6:** Commit `feat: add passkey metadata columns to credentials`.

**Release 1 is done when it's deployed** and prod shows `22|<0021's when>` for the Task 1 query, and `PRAGMA table_info(credentials)` lists the five columns.

### Task 3 (Release 2): Algorithm decoding, labels and the backfill

**Files:**
- Create: `shared/utils/passkey-algorithms.ts`
- Create: `server/utils/passkey-algorithms.ts`
- Create: `server/plugins/backfill-passkey-alg.ts`
- Test: `test/unit/passkey-algorithms.test.ts`, `server/utils/passkey-algorithms.test.ts`

**Interfaces:**
- Produces `algorithmLabel(alg: number | null): string` in `shared/` (client and server):

  | `alg` | Label |
  |---|---|
  | `-8` | `'EdDSA (Ed25519)'` |
  | `-7` | `'ES256 (P-256)'` |
  | `-35` | `'ES384 (P-384)'` |
  | `-257` | `'RS256 (RSA)'` |
  | `-48` | `'ML-DSA-44'` |
  | `-49` | `'ML-DSA-65'` |
  | `-50` | `'ML-DSA-87'` |
  | `null` | `'Unknown'` |
  | any other | `` `Unknown (alg ${alg})` `` |

- Produces `algFromPublicKey(publicKey: string): number` in `server/`. The argument is base64url COSE, as stored in `credentials.public_key`. It throws on undecodable input.
- Produces `backfillCredentialAlgs(): { updated: number; failed: string[] }` in `server/`. `failed` lists credential ids it couldn't decode.

- [ ] **Step 1: Write the failing tests.**
  - Fixtures:
    - ES256: `pQECAyYgASFYIAJO8qM8-hX2DayL1FxBcDaL7OjTJMRJyikSVykP5053IlggmbfwYlykU-qf1gEZ1ppWwegKWuk_frTx6-tVhW06n1A`
    - EdDSA: `pAEBAycgBiFYIC98COT7cNq-vGaWeFgg4XyRZvyHahEukbeomlm40cU5`
  - `algFromPublicKey`: ES256 → `-7`, EdDSA → `-8`, and `'not-cose'` throws.
  - `algorithmLabel`: every row of the table above.
  - `backfillCredentialAlgs`:
    - Seed a user plus three credentials with `alg` NULL: the ES256 key, the EdDSA key and `'not-cose'`.
    - First run: `{ updated: 2, failed: [<bad id>] }`, and the rows hold `-7` / `-8`.
    - Second run: `{ updated: 0, failed: [<bad id>] }`.
    - A row whose `alg` is already set is never touched.
- [ ] **Step 2:** Run both files. Expected: FAIL, because the modules don't exist.
- [ ] **Step 3: Implement.**
  - `algFromPublicKey` uses `decodeCredentialPublicKey(isoBase64URL.toBuffer(key)).get(cose.COSEKEYS.alg)` from `@simplewebauthn/server/helpers`.
  - The backfill selects `id, public_key WHERE alg IS NULL` and updates rows one at a time.
  - The Nitro plugin calls the backfill once at startup inside try/catch. It logs `updated` and `failed` through `consola` and never throws, so a bad row can't stop the server.
- [ ] **Step 4:** Rerun. Expected: PASS. Then run the gate.
- [ ] **Step 5:** Commit `feat: decode and label passkey algorithms; backfill alg at startup`.

### Task 4 (Release 2): Sign-up and sign-in record passkey metadata

**Files:**
- Create: `server/utils/webauthn-challenges.ts` (moved out of `authenticate.post.ts`)
- Modify: `server/api/webauthn/register.post.ts`, `server/api/webauthn/authenticate.post.ts`, `shared/auth.d.ts`
- Test: `server/utils/webauthn-challenges.test.ts`, `test/e2e/register-options.public.spec.ts`, `test/e2e/sign-in.public.spec.ts`

**Interfaces:**
- Produces `storeChallenge(event, challenge: string, attemptId: string): Promise<void>` and `getChallenge(event, attemptId: string): Promise<string>`. `getChallenge` deletes the row and throws 400 `'Challenge expired'` when the attempt is missing.
- Produces `SecureSessionData { credentialId?: string }`, the credential behind the current session.
- Consumes `algFromPublicKey` (Task 3).

- [ ] **Step 1: Write the failing tests.**
  - Unit (`webauthn-challenges.test.ts`): store, then get, returns the challenge. A second get of the same attemptId rejects with status 400 and message `'Challenge expired'`.
  - E2E (`register-options.public.spec.ts`): the `verify: false` response has a non-empty `creationOptions.challenge` and an `attemptId`. Today the challenge is `''` because nothing stores it.
  - E2E (`sign-in.public.spec.ts`, after the existing sign-up then sign-in test): read the user's row in `db/data/local-e2e.db` with `better-sqlite3`, as `reports.auth.spec.ts` does.
    - `alg` is one of `-8`, `-7`, `-257`.
    - `aaguid` is a string.
    - `created_at` is set.
    - `last_used_at` is set and ≥ `created_at`.
- [ ] **Step 2:** Run them. Expected: unit FAIL (no module); register-options FAIL (`challenge` is `''`); the sign-in DB check FAIL (NULLs).
- [ ] **Step 3: Implement.**
  - Move `authenticate.post.ts`'s challenge functions into `webauthn-challenges.ts`, and use them in both handlers.
  - `register.post.ts`:
    - Add `alg`, `aaguid` and `created_at` to the `insertCredential` statement, with `created_at` as `unixepoch()` in the SQL.
    - Pass `algFromPublicKey(credential.publicKey)` and `credential.aaguid ?? null`.
    - Add `secure: { credentialId: credential.id }` to `setUserSession`.
  - `authenticate.post.ts` `onSuccess`:
    - Set `lastUsedAt: new Date()` alongside `counter`.
    - Add `secure: { credentialId: credential.id }` to `setUserSession`.
- [ ] **Step 4:** Rerun. Expected: PASS. Then run the gate.
- [ ] **Step 5:** Commit `feat: store registration challenges and passkey metadata at sign-up and sign-in`.

### Task 5 (Release 2): The user's own passkeys: list, rename, remove

**Files:**
- Create: `server/utils/passkeys.ts`
- Create: `server/api/me/passkeys/index.get.ts`, `[id].patch.ts` and `[id].delete.ts`
- Modify: `shared/utils/abilities.ts`
- Test: `server/utils/passkeys.test.ts`, `test/unit/abilities.test.ts`

**Interfaces:**
- Produces `manageOwnPasskeys = defineAbility((user, ownerUserId: number | null) => ownerUserId !== null && user.id === ownerUserId)`.
- Produces in `server/utils/passkeys.ts`:
  - `type PasskeyView = { id: string; name: string | null; alg: number | null; algLabel: string; createdAt: Date | null; lastUsedAt: Date | null; current: boolean }`
  - `listPasskeys(userId: number, currentCredentialId?: string): PasskeyView[]`, ordered by `created_at`, oldest first, NULLs first.
  - `passkeyOwner(credentialId: string): number | null`
  - `renamePasskey(userId: number, credentialId: string, name: string): boolean`
  - `deletePasskey(userId: number, credentialId: string): 'deleted' | 'last' | 'not-found'`. It's a single statement:

    ```sql
    DELETE FROM credentials
    WHERE id = ? AND user_id = ?
      AND (SELECT count(*) FROM credentials WHERE user_id = ?) > 1
    ```

    When it changes zero rows, a follow-up lookup tells `'last'` apart from `'not-found'`.
- Produces these HTTP routes, all ownership-checked:

  | Route | Response |
  |---|---|
  | `GET /api/me/passkeys` | `PasskeyView[]` |
  | `PATCH /api/me/passkeys/[id]` | Body `{ name }`, validated as zod `string().trim().min(1).max(64)`; 204 |
  | `DELETE /api/me/passkeys/[id]` | 204, or 409 `'You can't remove your only passkey'` |

  `[id]` is URL-encoded base64url.

- [ ] **Step 1: Write the failing tests.**
  - Abilities: an owner is allowed; another user is denied; `null` (unknown credential) is denied.
  - `listPasskeys`:
    - Returns only that user's rows.
    - Marks `current` only for `currentCredentialId`.
    - Fills `algLabel`.
    - Returns NULL fields as `null` (legacy row, Review Focus 5).
  - `renamePasskey`: renames the owner's row; returns `false` for another user's id and leaves the row unchanged.
  - `deletePasskey`, for a user with two passkeys:
    - The first removal returns `'deleted'`.
    - Removing the remaining one returns `'last'` (Review Focus 1).
    - Another user's id returns `'not-found'` and deletes nothing (Review Focus 2).
- [ ] **Step 2:** Run them. Expected: FAIL (no module or ability).
- [ ] **Step 3: Implement the util and the three thin handlers.**
  - Handlers get the session with `getUserSession(event)`.
  - GET calls `authorizeRequest(event, manageOwnPasskeys, session.user?.id ?? null)`.
  - PATCH and DELETE call it with `passkeyOwner(id)`. An unknown id therefore gets 403, so ids can't be probed.
  - GET passes `session.secure?.credentialId`.
- [ ] **Step 4:** Rerun. Expected: PASS. Then run the gate; the drift test now covers the three files.
- [ ] **Step 5:** Commit `feat: let users list, rename and remove their own passkeys`.

### Task 6 (Release 2): `POST /api/webauthn/add` registers another passkey for the signed-in user

**Files:**
- Create: `server/api/webauthn/add.post.ts`
- Test: `test/e2e/add-passkey.public.spec.ts` (API checks; Task 7 adds the UI flow)

**Interfaces:**
- Consumes `storeChallenge`/`getChallenge` (Task 4), `algFromPublicKey` (Task 3), `manageOwnPasskeys` (Task 5) and `LEGACY_SUPPORTED_ALGORITHM_IDS`.
- Produces the endpoint for `useWebAuthn({ registerEndpoint: '/api/webauthn/add' }).register({ userName, passkeyName? })`.

- [ ] **Step 1: Write the failing tests** (e2e, against the API with `page.request`):
  - Without a session, a `verify: false` POST returns 401.
  - Signed in as a fresh user (signed up via `SIGN_UP_KEY`, as `sign-in.public.spec.ts` does), with another `userName`, it returns 400 `'Username does not match current session'`.
  - With the user's own `userName`:
    - It returns `creationOptions`.
    - `excludeCredentials` holds exactly the user's credential id.
    - `pubKeyCredParams` algs are `[-8, -7, -257]`.
- [ ] **Step 2:** Run them. Expected: FAIL (404).
- [ ] **Step 3: Implement** with `defineWebAuthnRegisterEventHandler`:
  - `getOptions`: the legacy algorithms.
  - `storeChallenge` / `getChallenge`.
  - `validateUser`:
    - Calls `authorizeRequest(event, manageOwnPasskeys, session.user?.id ?? null)`.
    - Rejects a `userName` that differs from the session's.
    - Returns `{ userName, userId, passkeyName }`, with `passkeyName` trimmed and capped at 64 characters, or `null`.
  - `excludeCredentials`: the session user's credential ids and transports. Look them up by session user id, not by the `userName` argument.
  - `onSuccess`: insert the credential with `name`, `alg`, `aaguid` and `created_at`. Don't change the session.
- [ ] **Step 4:** Rerun. Expected: PASS. Then run the gate.
- [ ] **Step 5:** Commit `feat: add a passkey to the signed-in account`.

### Task 7 (Release 2): Account page

**Files:**
- Create: `app/pages/account.vue`
- Modify: `app/composable/useMobileNav.ts` (`authedDropdown`), `test/e2e/webauthn.ts`
- Test: `test/e2e/account.public.spec.ts`

**Interfaces:**
- Consumes the Task 5 routes (`algLabel` comes from the API) and the Task 6 endpoint.
- `addVirtualAuthenticator(page)` now returns `{ client: CDPSession; authenticatorId: string }`. Existing callers ignore the result.

The page:
- `definePageMeta({ middleware: ['auth'] })`, titled "Your passkeys".
- Data comes from `useLazyApiFetch('/api/me/passkeys', { server: false })`, with `isAwaitingData` for loading.
- Each row shows:
  - The name, or `Passkey` when the name is NULL.
  - The algorithm label.
  - `Added <date>`, or `Added before tracking` when the date is NULL.
  - `Last used <date>`, or `Not used since tracking began` when the date is NULL.
  - A `This device` badge when `current`.
- Buttons with these accessible names:
  - **Add passkey**: optional `Passkey name` input, then `register` through `/api/webauthn/add`, then refresh.
  - **Rename**: inline `Passkey name` input, then **Save**.
  - **Remove**: a confirm modal whose button is **Remove passkey**. Disabled when only one passkey remains.
- After a remove succeeds: `try { await sendSignal({ signalName: 'unknownCredential', rpID: location.hostname, credentialID }) } catch {}`. It's best effort; unsupported browsers throw.
- With exactly one passkey, a nudge: "Add a passkey on another device so you don't get locked out."
- Errors show a toast through `reportNonAuthError` or the WebAuthn error message, as `sign-up.vue` does.
- Nav: add `{ label: 'Passkeys', icon: 'i-heroicons-finger-print', to: '/account' }` to `authedDropdown` for every signed-in user.

- [ ] **Step 1: Write the failing e2e test.** One serial flow in a fresh context:
  1. Authenticator A signs up `e2e-passkeys` with `SIGN_UP_KEY`.
  2. Set that row's `name`, `aaguid`, `created_at` and `last_used_at` to NULL in the e2e DB, to simulate a passkey from before tracking. On `/account`:
     - One row named `Passkey`, showing `Added before tracking` and marked `This device`.
     - The nudge is visible and **Remove** is disabled.
  3. Export A's credentials (`WebAuthn.getCredentials`), remove A and add authenticator B.
  4. **Add passkey** named `Laptop`: two rows.
  5. Rename the first row to `Phone`.
  6. Clear cookies and sign in with B: `Laptop` shows `This device`.
  7. Swap B for authenticator C holding A's exported credential, and sign in: `Phone` shows `This device`.
  8. Remove `Laptop`: one row, **Remove** disabled.
  9. A direct `DELETE /api/me/passkeys/<Phone id>` returns 409.
  10. Assert no hydration warnings on `/account` (`collectHydrationWarnings`).
- [ ] **Step 2:** Run it. Expected: FAIL (`/account` 404).
- [ ] **Step 3:** Implement the page, the nav item and the helper's return value.
- [ ] **Step 4:** Rerun. Expected: PASS. Then run the gate, including `test/nuxt` nav tests if any reference `authedDropdown`.
- [ ] **Step 5:** Commit `feat: account page to manage passkeys`.

### Task 8 (Release 2): Passkey column in the admin users table

**Files:**
- Modify: `server/utils/passkeys.ts`, `server/api/users/index.get.ts`, `app/pages/settings.vue`
- Test: `server/utils/passkeys.test.ts`, `test/e2e/settings.auth.spec.ts`

**Interfaces:**
- Consumes `algorithmLabel` (Task 3), imported in `settings.vue`.
- Produces `passkeySummary(userIds: number[]): Map<number, { count: number; algs: number[] }>`, with `algs` distinct and sorted.
- `GET /api/users` rows gain `passkeyCount: number` and `passkeyAlgs: number[]`.

- [ ] **Step 1: Write the failing tests.**
  - Unit: a user with two ES256 passkeys and one EdDSA → `{ count: 3, algs: [-8, -7] }`. A user with none is absent from the map; the handler maps that to `0` / `[]`.
  - E2E: the settings table has a `Passkeys` header, and the `e2e-admin` row shows `1 · ` followed by that passkey's label.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:**
  - Implement `passkeySummary` and merge it into the `/api/users` result.
  - Add the column `{ id: 'passkeys', header: 'Passkeys' }` with a `#passkeys-cell` slot showing `count · labels joined by ', '`.
- [ ] **Step 4:** Rerun. Expected: PASS. Then run the gate; the settings hydration test must still pass.
- [ ] **Step 5:** Commit `feat: show passkey count and types in the admin users table`.

**Release 2 deploy check:** startup logs show the backfill's `updated` count, and no `failed` ids, or failures that are investigated. Then on prod, `SELECT alg, count(*) FROM credentials GROUP BY alg` has no NULL row. That's the baseline Stream D tracks.

---

## Rulings made while writing this plan

1. **Ship B in two releases.** Production migrates in a post-deploy hook after the health check, so new code briefly runs on the old schema. The user accepts that window in general. When they don't want it, they split a migration PR from the code PR and keep both backward and forward compatible. B uses that split because here the window would break sign-up and sign-in. — If one release is preferred, merge the two branches; the only cost is a brief sign-in outage during deploy.
2. **Task 1 (fix `db:migrate`) was added.** The spec didn't know `db:migrate` had become `drizzle-kit up`. — Without it, B's migration never reaches prod and Release 2 breaks sign-up.
3. **`algorithmLabel` goes in `shared/`, `algFromPublicKey` in `server/`.** The spec put both in `shared/utils`, but the decoder imports `@simplewebauthn/server`, which must not be bundled into the client. — Costs nothing if wrong; it's one more file.
4. **The `alg` backfill runs at server startup.** A SQL migration can't decode COSE keys. It's idempotent and can't crash the server. — If it's slow on a large table, startup is delayed; prod has a handful of users.
5. **No AAGUID provider names in B.** SimpleWebAuthn 14.2's `ConvenienceMetadataService` downloads FIDO metadata over the network at runtime. The AAGUID is stored, so names can come later. — Users see the algorithm, not "iCloud Keychain", for now.
6. **B keeps nuxt-auth-utils' random user handle per registration.** It never passes `userID`, and existing passkeys' handles were never stored. Each passkey shows as its own entry in a password manager. `excludeCredentials` matches credential ids, so it still blocks duplicates on one authenticator. — Stream D needs a stable handle for the `allAcceptedCredentials` signal and should revisit this.
7. **One ability, `manageOwnPasskeys(user, ownerUserId)`,** mirroring `deleteSubscription`. GET passes the session user's id. An unknown passkey id gets 403, not 404, so ids can't be probed.
8. **"This device" means the passkey behind the current session** (`secure.credentialId`, set at sign-up and sign-in). Sessions from before Release 2 show no marker until the user signs in again.
