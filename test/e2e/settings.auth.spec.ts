import { test, expect } from '@playwright/test'
import Database from 'better-sqlite3'
import { collectHydrationWarnings } from './hydration'
import { E2E_DB_FILE } from './webauthn'
import { algorithmLabel } from '../../shared/utils/passkey-algorithms'

// Auth/admin page. The integration sub-components (and their toggles) render
// after /api/integrations resolves; the section headings are server-rendered.

test('settings page loads with integration controls', async ({ page }) => {
  await page.goto('/settings')
  await expect(page.getByRole('heading', { name: 'Mastodon' })).toBeVisible()
  // UToggle (v2) → USwitch (v3); both expose role="switch".
  await expect(page.locator('[role="switch"]').first()).toBeVisible()
})

// The users table loads client-side (server: false). Its loading state must
// render the same on the server and in the browser's first (hydrating) render.
test('settings page hydrates without mismatches', async ({ page }) => {
  const hydrationWarnings = collectHydrationWarnings(page)
  await page.goto('/settings')
  await expect(page.locator('table tbody tr', { hasText: 'e2e-admin' })).toBeVisible()
  expect(hydrationWarnings).toEqual([])
})

test('users table shows each user\'s passkey count and types', async ({ page }) => {
  // The virtual authenticator registers with the first supported algorithm.
  const db = new Database(E2E_DB_FILE, { readonly: true })
  let alg: number | null
  try {
    alg = (db
      .prepare('SELECT c.alg FROM credentials c JOIN users u ON u.id = c.user_id WHERE u.username = ?')
      .get('e2e-admin') as { alg: number | null }).alg
  } finally {
    db.close()
  }

  await page.goto('/settings')
  await expect(page.getByRole('columnheader', { name: 'Passkeys' })).toBeVisible()
  const row = page.locator('table tbody tr', { hasText: 'e2e-admin' })
  await expect(row).toContainText(`1 · ${algorithmLabel(alg)}`)
})
