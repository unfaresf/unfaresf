import { test, expect, type Page } from '@playwright/test'
import Database from 'better-sqlite3'
import { addVirtualAuthenticator } from './webauthn'

// Matches DB_FILE_NAME in .env.e2e.
const E2E_DB_FILE = 'db/data/local-e2e.db'
// Matches .env.e2e (see global-setup.ts).
const SIGN_UP_KEY = '7e3717d6-ccc8-444d-a8e7-78e212e842f9'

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

async function signUp(page: Page, userName: string) {
  await addVirtualAuthenticator(page)
  await page.goto(`/sign-up?invite-id=${SIGN_UP_KEY}`)
  await waitForHydratedButton(page, /sign up/i)
  await page.locator('input[name="username"]').fill(userName)
  await page.getByRole('button', { name: /sign up/i }).click()
  await expect
    .poll(async () => (await (await page.request.get('/api/_auth/session')).json()).user?.userName, { timeout: 30_000 })
    .toBe(userName)
}

function credentialsOf(userName: string) {
  const db = new Database(E2E_DB_FILE, { readonly: true })
  try {
    return db
      .prepare('SELECT c.id, c.name FROM credentials c JOIN users u ON u.id = c.user_id WHERE u.username = ?')
      .all(userName) as { id: string; name: string | null }[]
  } finally {
    db.close()
  }
}

test('adding a passkey without a session returns 401', async ({ request }) => {
  const res = await request.post('/api/webauthn/add', {
    data: { verify: false, user: { userName: 'e2e-add-nobody' } },
  })
  expect(res.status()).toBe(401)
})

test('adding a passkey is bound to the signed-in user', async ({ page }) => {
  const userName = `e2e-add-${Date.now()}`
  await signUp(page, userName)
  const own = credentialsOf(userName)
  expect(own).toHaveLength(1)

  const other = await page.request.post('/api/webauthn/add', {
    data: { verify: false, user: { userName: 'someone-else' } },
  })
  expect(other.status()).toBe(400)
  expect((await other.json()).message).toBe('Username does not match current session')

  const res = await page.request.post('/api/webauthn/add', {
    data: { verify: false, user: { userName, passkeyName: 'Second' } },
  })
  expect(res.status()).toBe(200)
  const { creationOptions, attemptId } = await res.json()
  expect(attemptId).toBeTruthy()
  expect(creationOptions.excludeCredentials.map((c: { id: string }) => c.id)).toEqual([own[0]!.id])
  expect(creationOptions.pubKeyCredParams.map((p: { alg: number }) => p.alg)).toEqual([-8, -7, -257])
})

test("another user's passkey cannot be renamed or removed (403, unchanged)", async ({ page }) => {
  await signUp(page, `e2e-owner-${Date.now()}`)
  const [victim] = credentialsOf('e2e-admin')
  expect(victim).toBeTruthy()
  const url = `/api/me/passkeys/${encodeURIComponent(victim!.id)}`

  const patch = await page.request.patch(url, { data: { name: 'Hijacked' } })
  expect(patch.status()).toBe(403)
  const del = await page.request.delete(url)
  expect(del.status()).toBe(403)

  expect(credentialsOf('e2e-admin')).toEqual([victim])
})
