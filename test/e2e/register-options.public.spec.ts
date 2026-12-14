import { test, expect } from '@playwright/test'

// Matches .env.e2e (see global-setup.ts). With `verify: false` the register
// endpoint only returns creation options; no user or credential is stored.
const SIGN_UP_KEY = '7e3717d6-ccc8-444d-a8e7-78e212e842f9'

test('registration options advertise only the legacy algorithms (EdDSA, ES256, RS256)', async ({ request }) => {
  const res = await request.post('/api/webauthn/register', {
    data: { verify: false, user: { userName: 'e2e-options-probe', inviteId: SIGN_UP_KEY } },
  })
  expect(res.status()).toBe(200)
  const { creationOptions } = await res.json()
  expect(creationOptions.pubKeyCredParams.map((p: { alg: number }) => p.alg)).toEqual([-8, -7, -257])
})

test('registration options carry a stored challenge and an attemptId', async ({ request }) => {
  const res = await request.post('/api/webauthn/register', {
    data: { verify: false, user: { userName: 'e2e-challenge-probe', inviteId: SIGN_UP_KEY } },
  })
  expect(res.status()).toBe(200)
  const { creationOptions, attemptId } = await res.json()
  expect(creationOptions.challenge).toBeTruthy()
  expect(attemptId).toBeTruthy()
})
