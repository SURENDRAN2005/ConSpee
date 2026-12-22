import assert from 'node:assert/strict'
import { createAppServer } from '../server/index.mjs'
import { loadPersonal, fuseUserState, rankRooms, scenarioEmbedding32, scoreScenarioMLP, selectPrompt, decideAdaptation, dualLoopDecide } from '../dist/coach.js'
import { summary } from '../dist/dsp.js'
import { compute } from '../dist/checkin.js'
import { analyse } from '../dist/audio.js'
import {
  freshUserData,
  hashPassword,
  hashToken,
  newSessionToken,
  normalizeEmail,
  sanitizeUserData,
  verifyPassword,
} from '../server/security.mjs'

import { readFile } from 'node:fs/promises'
await loadPersonal(async () => (await readFile('dist/personal.f16')).buffer)

// 1. Security helpers (Argon2id + legacy scrypt upgrade)
const pwHash = await hashPassword('correct-horse-battery')
assert.ok(pwHash.startsWith('$argon2id$'))
assert.equal(await verifyPassword('correct-horse-battery', pwHash), true)
assert.equal(await verifyPassword('wrong-password', pwHash), false)
assert.equal(await verifyPassword('anything', 'invalid'), false)

assert.equal(normalizeEmail('  Alice@Example.COM '), 'alice@example.com')
assert.equal(normalizeEmail('not-an-email'), null)

const tok = newSessionToken()
assert.ok(tok.length >= 32)
assert.equal(hashToken(tok).length, 64)

const sanitized = sanitizeUserData({
  log: Array.from({ length: 250 }, (_, i) => ({ i })),
  auto: 1,
  large: false,
  goal: 2,
  extra: 'ignored',
})
assert.equal(sanitized.log.length, 200)
assert.equal(sanitized.auto, true)
assert.equal(sanitized.goal, 2)
assert.equal('extra' in sanitized, false)

// 2. Minimal in-memory MongoDB collection mock for 8-collection HTTP route testing
function makeMockDb() {
  let seq = 1
  const store = {}
  const matches = (doc, q) =>
    Object.entries(q).every(([k, v]) => {
      if (v && typeof v === 'object' && '$gt' in v) return doc[k] > v.$gt
      return doc[k] === v
    })
  return {
    _store: store,
    collection(name) {
      const list = (store[name] ??= [])
      return {
        async findOne(q) {
          return list.find((d) => matches(d, q)) || null
        },
        find(q) {
          let rows = list.filter((d) => matches(d, q))
          let skipN = 0
          let limitN = rows.length
          return {
            sort(spec) {
              const [[k, dir]] = Object.entries(spec)
              rows = [...rows].sort((a, b) => (a[k] < b[k] ? -dir : a[k] > b[k] ? dir : 0))
              return this
            },
            skip(n) {
              skipN = n
              return this
            },
            limit(n) {
              limitN = n
              return this
            },
            async toArray() {
              return rows.slice(skipN, skipN + limitN)
            },
          }
        },
        async insertOne(doc) {
          const copy = { _id: doc._id || `id-${seq++}`, ...doc }
          list.push(copy)
          return { insertedId: copy._id }
        },
        async updateOne(q, update, opts = {}) {
          let hit = list.find((d) => matches(d, q))
          if (!hit && opts.upsert) {
            hit = { _id: `id-${seq++}`, ...q }
            if (update.$setOnInsert) Object.assign(hit, update.$setOnInsert)
            list.push(hit)
          }
          if (hit && update.$set) Object.assign(hit, update.$set)
        },
        async deleteOne(q) {
          const idx = list.findIndex((d) => matches(d, q))
          if (idx >= 0) list.splice(idx, 1)
        },
        async deleteMany(q) {
          for (let i = list.length - 1; i >= 0; i--) {
            if (matches(list[i], q)) list.splice(i, 1)
          }
        },
      }
    },
  }
}

// 3. Unconfigured DB returns 503 on auth endpoints
{
  const srv = createAppServer({
    resolveDb: async () => null,
    dbStatus: () => ({ configured: false, connected: false, error: 'MONGODB_URI is not set.' }),
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${srv.address().port}`
  const health = await fetch(base + '/api/health')
  assert.equal(health.status, 200)
  const hJson = await health.json()
  assert.equal(hJson.configured, false)

  const reg = await fetch(base + '/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'a@b.com', password: 'password123' }),
  })
  assert.equal(reg.status, 503)
  await new Promise((r) => srv.close(r))
}

// 4. Full register -> me -> sync -> logout -> login -> delete flow
{
  const db = makeMockDb()
  const srv = createAppServer({
    resolveDb: async () => db,
    dbStatus: () => ({ configured: true, connected: true, error: null }),
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${srv.address().port}`

  const regRes = await fetch(base + '/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'speaker@example.com',
      password: 'password123',
      name: 'Alex',
      data: { ...freshUserData(), large: true },
    }),
  })
  assert.equal(regRes.status, 201)
  const cookie = regRes.headers.get('set-cookie').split(';')[0]
  assert.ok(cookie.startsWith('conspee_session='))
  const regBody = await regRes.json()
  assert.equal(regBody.user.email, 'speaker@example.com')
  assert.equal(regBody.data.large, true)

  const meRes = await fetch(base + '/api/auth/me', { headers: { Cookie: cookie } })
  assert.equal(meRes.status, 200)
  assert.equal((await meRes.json()).user.name, 'Alex')

  const putRes = await fetch(base + '/api/data', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ data: { ...freshUserData(), goal: 3 } }),
  })
  assert.equal(putRes.status, 200)

  const outRes = await fetch(base + '/api/auth/logout', {
    method: 'POST',
    headers: { Cookie: cookie },
  })
  assert.equal(outRes.status, 200)

  const meAfterOut = await fetch(base + '/api/auth/me', { headers: { Cookie: cookie } })
  assert.equal((await meAfterOut.json()).user, null)

  const badLogin = await fetch(base + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'speaker@example.com', password: 'wrongpassword' }),
  })
  assert.equal(badLogin.status, 401)

  const goodLogin = await fetch(base + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'speaker@example.com', password: 'password123' }),
  })
  assert.equal(goodLogin.status, 200)
  const loginCookie = goodLogin.headers.get('set-cookie').split(';')[0]
  assert.equal((await goodLogin.json()).data.goal, 3)

  const delRes = await fetch(base + '/api/data', {
    method: 'DELETE',
    headers: { Cookie: loginCookie },
  })
  assert.equal(delRes.status, 200)
  assert.equal((await delRes.json()).data.goal, null)

  // Verify 8-collection sync, idempotency, pagination & secure account deletion
  const syncPayload = {
    ...freshUserData(),
    role: 0,
    goal: 2,
    age: 1,
    check: {
      stress: true,
      avoid: false,
      confidence: 2,
      date: 1700000000000,
      domains: { affective: { mean: 2 } },
    },
    log: [
      {
        client_id: 'turn-unique-1',
        at: 1700000005000,
        room: 2,
        level: 1,
        prompt: 'Introduce yourself.',
        comfort: 2,
        confidence: 2,
        confidence10: 8,
        anxiety: 3,
        completed: true,
        stats: { seconds: 12, windows: 4, flagged: 1, counts: [1, 0, 0, 0, 0], quiet: 1.5, gaps: 1, rate: 130, syllables: 24, estSS: 4 },
      },
    ],
  }
  const s1 = await fetch(base + '/api/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: loginCookie },
    body: JSON.stringify({ data: syncPayload }),
  })
  assert.equal(s1.status, 200)
  // Duplicate sync with same client_id must be idempotent
  const s2 = await fetch(base + '/api/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: loginCookie },
    body: JSON.stringify({ data: syncPayload }),
  })
  assert.equal(s2.status, 200)
  assert.equal(db._store.practice_sessions.length, 1)
  assert.equal(db._store.speech_assessments.length, 1)
  assert.equal(db._store.psychological_assessments.length, 1)
  assert.equal(db._store.conversation_sessions.length, 1)
  assert.equal(db._store.user_profiles.length, 1)
  assert.equal(db._store.user_preferences.length, 1)
  assert.equal(db._store.user_progress[0].completed_sessions, 1)

  const sessRes = await fetch(base + '/api/sessions?limit=5&skip=0', { headers: { Cookie: loginCookie } })
  assert.equal(sessRes.status, 200)
  assert.equal((await sessRes.json()).sessions.length, 1)

  const delAcct = await fetch(base + '/api/auth/account', {
    method: 'DELETE',
    headers: { Cookie: loginCookie },
  })
  assert.equal(delAcct.status, 200)
  assert.equal(db._store.users.length, 0)
  assert.equal(db._store.practice_sessions.length, 0)

  await new Promise((r) => srv.close(r))
}

console.log('Auth security and API routes OK')

// 4b. Google OAuth redirect & callback flow
{
  const db = makeMockDb()
  const srv = createAppServer({
    resolveDb: async () => db,
    dbStatus: () => ({ configured: true, connected: true, error: null }),
    getGoogleCreds: () => ({ clientId: 'gid', clientSecret: 'gsecret' }),
    fetchImpl: async (url) => {
      if (String(url).includes('oauth2.googleapis.com/token')) {
        return new Response(JSON.stringify({ access_token: 'gtok' }), { status: 200 })
      }
      return new Response(
        JSON.stringify({ sub: 'sub-1', email: 'googleuser@example.com', name: 'Google User', email_verified: true }),
        { status: 200 },
      )
    },
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${srv.address().port}`

  const start = await fetch(base + '/api/auth/google', { redirect: 'manual' })
  assert.equal(start.status, 302)
  const loc = new URL(start.headers.get('location'))
  assert.equal(loc.hostname, 'accounts.google.com')
  const stateVal = loc.searchParams.get('state')
  const stateCookie = start.headers.get('set-cookie').split(';')[0]

  const cb = await fetch(`${base}/api/auth/google/callback?code=abc&state=${encodeURIComponent(stateVal)}`, {
    redirect: 'manual',
    headers: { Cookie: stateCookie },
  })
  assert.equal(cb.status, 302)
  assert.equal(cb.headers.get('location'), '/')
  const sessionCookie = cb.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .find((c) => c.startsWith('conspee_session='))
  assert.ok(sessionCookie)

  const me = await fetch(base + '/api/auth/me', { headers: { Cookie: sessionCookie } })
  const meJson = await me.json()
  assert.equal(meJson.user.email, 'googleuser@example.com')
  assert.equal(meJson.googleEnabled, true)

  await new Promise((r) => srv.close(r))
}
console.log('Google OAuth routes OK')

// 5. ANSIT-Net M1 DSP pace + M3/M4/M5/M6 modules
{
  const fused = fuseUserState({ role: 1, goal: 2, check: { stress: true, confidence: 0 }, log: [] })
  assert.equal(fused.ease, true)
  assert.equal(fused.Z.length, 128)
  assert.deepEqual(fused.dims, { S: 256, P: 64, U: 64, H: 64, Z: 128 })
  assert.ok(Math.abs(fused.alpha.S + fused.alpha.P + fused.alpha.U + fused.alpha.H - 1) < 1e-6)
  assert.equal(fused.alpha.S, 0) // missing Speech source is masked

  const ranked = rankRooms({ role: 1, goal: 2, log: [] })
  assert.equal(ranked.length, 6)
  assert.equal(ranked[0].i, 2)
  assert.ok(ranked[0].pct >= ranked[1].pct)
  assert.equal(scenarioEmbedding32(2).length, 32)
  const mlpOut = scoreScenarioMLP(fused.Z, 2)
  assert.ok(mlpOut >= 0 && mlpOut <= 1)

  const p1 = selectPrompt({ role: 1, log: [{ prompt: 'Please introduce yourself.' }] }, 2, 0, 0)
  assert.ok(typeof p1 === 'string' && p1.length > 0)

  const dec = decideAdaptation(1, 0, 1, null, null)
  assert.equal(dec.next, 0)
  assert.equal(dec.action, 'Reduce difficulty')

  const s = summary(new Float32Array(32000).fill(0.03))
  assert.ok('rate' in s && 'syllables' in s)

  const m2 = compute({
    stress: true,
    avoidance: false,
    confidence: 5,
    participation: 7,
    impact: 3,
    items: { tense: 2, uneasy: 2, frustrated: 1 },
    scenario: 'Interview',
    anxiety: { Interview: 6 },
  })
  assert.equal(m2.fusion.profile64.length, 64)
  assert.equal(m2.fusion.encoder, 'mlp-52-128-64-gelu')

  const aOut = analyse(new Float32Array(48000).fill(0.03), [
    { flags: [true, false, false, false, false] },
  ])
  assert.ok('eventSeconds' in aOut && 'estSS' in aOut)

  const sim = dualLoopDecide({ level: 1, speechPerf: 0.7, anxiety: 4, confidence: 6 })
  assert.equal(sim.action, 'Maintain difficulty')
  assert.equal(sim.next, 1)
  assert.equal(sim.userState.length, 8)
  const highAnx = dualLoopDecide({ level: 1, speechPerf: 0.95, anxiety: 9, confidence: 2 })
  assert.notEqual(highAnx.action, 'Increase difficulty')
}
console.log('ANSIT-Net M1-M6 modules OK')
