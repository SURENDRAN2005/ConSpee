import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { createAppServer } from '../server/index.mjs'

function makeMockDb() {
  let seq = 1
  const store = {}
  const matches = (doc, q) =>
    Object.entries(q).every(([k, v]) => {
      if (v && typeof v === 'object' && '$gt' in v) return doc[k] > v.$gt
      return doc[k] === v
    })
  return {
    collection(name) {
      const list = (store[name] ??= [])
      return {
        async findOne(q) {
          return list.find((d) => matches(d, q)) || null
        },
        find(q) {
          return {
            sort() { return this },
            skip() { return this },
            limit() { return this },
            async toArray() { return list.filter((d) => matches(d, q)) },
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

const server = createAppServer({
  resolveDb: async () => db,
  dbStatus: () => ({ configured: true, connected: true, error: null }),
})
const db = makeMockDb()
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const base = 'http://127.0.0.1:' + server.address().port

let browser
try {
  browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome', headless: true })
  const context = await browser.newContext({ viewport: { width: 360, height: 800 } })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))

  const main = page.locator('main')
  const click = (name) => main.getByRole('button', { name, exact: typeof name === 'string' }).first().click()
  const fits = async () => {
    const overflow = await page.evaluate(() =>
      [...document.querySelectorAll('body *')]
        .filter((el) => el.getBoundingClientRect().right > innerWidth + 1)
        .map((el) => el.tagName + '.' + el.className + ' at ' + el.getBoundingClientRect().right),
    )
    assert.deepEqual(overflow, [], 'Horizontal overflow: ' + overflow.join(', '))
  }

  await page.goto(base)
  await fits()

  // 1. Register a new account
  await page.locator('header').getByRole('button', { name: 'Sign in' }).click()
  await fits()
  await click('Create account')
  await main.locator('[name=name]').fill('Test Speaker')
  await main.locator('[name=email]').fill('test@example.com')
  await main.locator('[name=password]').fill('password123')
  await main.locator('#authForm button[type=submit]').click()
  await page.locator('header').getByRole('button', { name: 'Test Speaker' }).waitFor()

  // 2. Check in + Psychological profile (12 steps)
  await click(/Check in/)
  await click('No')
  await click('No')
  await click('Confident')
  await click('Job interview')
  await click('Reflect on this week')
  for (let i = 0; i < 9; i++) await click('Rarely')
  await click('Willing')
  await click('A little nervous')
  await click('A little')
  assert.match(await main.innerText(), /Psychological profile/i)

  // 3. Practice room session without mic + save
  await click(/Try Job interview/i)
  await click('Enter room')
  await click('Practise without mic')
  await click('I’ve finished')
  await click('Comfortable')
  await click('Confident')
  await click('Keep this pace')
  await click('View Progress')
  assert.match(await main.innerText(), /1 saved session/)
  await click('Progress report & clinician review')
  await main.locator('#note').fill('Steady progress in interview practice.')
  await click('Save note')

  // 4. Sign out -> local data cleared
  await page.locator('header').getByRole('button', { name: 'Test Speaker' }).click()
  await click('Sign out')
  await page.locator('header').getByRole('button', { name: 'Sign in' }).waitFor()
  await page.locator('header').getByRole('button', { name: 'Progress' }).click()
  assert.match(await main.innerText(), /After an activity, save your summary/)

  // 5. Sign back in -> past progress & note restored from server
  await page.locator('header').getByRole('button', { name: 'Sign in' }).click()
  await main.locator('[name=email]').fill('test@example.com')
  await main.locator('[name=password]').fill('password123')
  await main.locator('#authForm button[type=submit]').click()
  await page.locator('header').getByRole('button', { name: 'Test Speaker' }).waitFor()
  await page.locator('header').getByRole('button', { name: 'Progress' }).click()
  assert.match(await main.innerText(), /1 saved session/)
  await click('Progress report & clinician review')
  assert.equal(await main.locator('#note').inputValue(), 'Steady progress in interview practice.')

  // 6. Responsive check at 320px and 1280px
  await page.setViewportSize({ width: 320, height: 640 })
  await fits()
  await page.setViewportSize({ width: 1280, height: 800 })
  await fits()

  assert.deepEqual(errors, [])
  console.log('E2E auth, psychological profile, practice, restore and responsive checks OK')
} finally {
  await browser?.close()
  await new Promise((r) => server.close(r))
}
