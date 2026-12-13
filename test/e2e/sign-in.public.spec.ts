import { test, expect, type Page } from '@playwright/test'
import Database from 'better-sqlite3'
import { addVirtualAuthenticator } from './webauthn'

// Matches DB_FILE_NAME in .env.e2e.
const E2E_DB_FILE = 'db/data/local-e2e.db'

// Matches .env.e2e (see global-setup.ts): the SIGN_UP_KEY as invite-id creates
// a user without an invite row.
const SIGN_UP_KEY = '7e3717d6-ccc8-444d-a8e7-78e212e842f9'

// Clicking before the button is hydrated does nothing (or, for the sign-up
// form, a native GET submit), so wait for Vue to own it first.
async function waitForHydratedButton(page: Page, label: RegExp) {
  await page.waitForFunction(
    (source) => {
      const re = new RegExp(source, 'i')
      const btn = [...document.querySelectorAll('button')].find((b) => re.test(b.textContent ?? '')) as
        | (HTMLButtonElement & { __vnode?: unknown; __vueParentComponent?: unknown })
        | undefined
      return !!(btn && (btn.__vueParentComponent || btn.__vnode))
    },
    label.source,
    { timeout: 15_000 },
  )
}

async function sessionCookie(page: Page) {
  const cookies = await page.context().cookies()
  return cookies.find((c) => c.name === 'unfare-session')?.value
}

// The signed-in user, read the way the app reads it. A cookie alone proves
// nothing: reading the session (e.g. in register's validateUser) can set an
// empty one.
async function sessionUserName(page: Page): Promise<string | undefined> {
  const res = await page.request.get('/api/_auth/session')
  return (await res.json()).user?.userName
}

test('a passkey registered at sign-up signs the user back in', async ({ page }) => {
  await addVirtualAuthenticator(page)

  await page.goto(`/sign-up?invite-id=${SIGN_UP_KEY}`)
  await waitForHydratedButton(page, /sign up/i)
  await page.locator('input[name="username"]').fill('e2e-sign-in')
  await page.getByRole('button', { name: /sign up/i }).click()
  await expect.poll(() => sessionUserName(page), { timeout: 30_000 }).toBe('e2e-sign-in')

  // Drop the session but keep the virtual authenticator (and its passkey).
  await page.context().clearCookies()
  expect(await sessionCookie(page)).toBeUndefined()

  await page.goto('/sign-in')
  await waitForHydratedButton(page, /sign in/i)
  await page.getByRole('button', { name: /sign in/i }).click()
  await expect.poll(() => sessionUserName(page), { timeout: 30_000 }).toBe('e2e-sign-in')
  await expect(page).not.toHaveURL(/\/sign-in/)

  // Sign-up and sign-in recorded the passkey's metadata.
  const db = new Database(E2E_DB_FILE, { readonly: true })
  try {
    const row = db
      .prepare(
        `SELECT c.alg, c.aaguid, c.created_at AS createdAt, c.last_used_at AS lastUsedAt
         FROM credentials c JOIN users u ON u.id = c.user_id WHERE u.username = ?`,
      )
      .get('e2e-sign-in') as { alg: number | null; aaguid: string | null; createdAt: number | null; lastUsedAt: number | null }
    expect([-8, -7, -257]).toContain(row.alg)
    expect(typeof row.aaguid).toBe('string')
    expect(row.createdAt).not.toBeNull()
    expect(row.lastUsedAt).not.toBeNull()
    expect(row.lastUsedAt!).toBeGreaterThanOrEqual(row.createdAt!)
  } finally {
    db.close()
  }
})

test('signing up with an unknown invite shows "Invalid invite" and signs no one in', async ({ page }) => {
  await addVirtualAuthenticator(page)

  // A well-formed UUID that is neither an invite row nor the SIGN_UP_KEY.
  await page.goto('/sign-up?invite-id=00000000-0000-4000-8000-000000000000')
  await waitForHydratedButton(page, /sign up/i)
  await page.locator('input[name="username"]').fill('e2e-bad-invite')
  await page.getByRole('button', { name: /sign up/i }).click()

  await expect(page.getByText('Invalid invite').first()).toBeVisible({ timeout: 15_000 })
  expect(await sessionUserName(page)).toBeUndefined()
})
