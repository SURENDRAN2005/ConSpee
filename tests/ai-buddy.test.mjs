import assert from 'node:assert/strict'
import fs from 'node:fs'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { createAppServer } from '../server/index.mjs'
import { validateQuestion, validateAnswer, cleanModelText } from '../dist/ai/utils/question-validator.js'
import { buildQaMessages } from '../dist/ai/prompts/qa-prompts.js'
import { buildQgMessages } from '../dist/ai/prompts/qg-prompts.js'
import { QuestionAnsweringService } from '../dist/ai/services/QuestionAnsweringService.js'
import { QuestionGenerationService } from '../dist/ai/services/QuestionGenerationService.js'
import { AI_BUDGET_BYTES } from '../dist/ai/utils/model-cache.js'

// 1. Prompt & validator unit tests
assert.equal(cleanModelText('Question: "Can you introduce yourself?"'), 'Can you introduce yourself?')
assert.equal(validateQuestion('', {}).ok, false)
assert.equal(validateQuestion('You have a clinical diagnosis of severe stuttering.', {}).ok, false)
assert.equal(
  validateQuestion('Tell me about your hobby?', { seen: ['Tell me about your hobby?'] }).ok,
  false,
)
assert.equal(validateQuestion('Tell me about a project you enjoyed', { level: 0 }).text, 'Tell me about a project you enjoyed?')
assert.equal(validateAnswer('You can start with your name and role').text, 'You can start with your name and role.')

const qaMsgs = buildQaMessages({
  userText: 'What should I say during an interview introduction?',
  scenario: 'Job interview',
  profession: 'Student',
  difficulty: 'Beginner',
})
assert.equal(qaMsgs[0].role, 'system')
assert.match(qaMsgs[0].content, /ConSpee AI Buddy/)

const qgMsgs = buildQgMessages({
  scenario: 'Job interview',
  difficulty: 'Intermediate',
  profession: 'Job seeker',
  seen: ['Please introduce yourself.'],
})
assert.match(qgMsgs[1].content, /Intermediate/)

// 2. Service tests with mock worker + fallback verification
const mockWorker = async (msg) => {
  const txt = msg.messages[1].content.includes('Generate exactly one')
    ? 'What project are you most proud of?'
    : 'Start with your name, your background, and one skill you enjoy.'
  return { text: txt, latencyMs: 42, device: 'wasm' }
}
const qaSvc = new QuestionAnsweringService(mockWorker)
const qgSvc = new QuestionGenerationService(mockWorker)
const qaRes = await qaSvc.answer({ userText: 'How do I introduce myself?' })
assert.equal(qaRes.source, 'smollm2')
const qgRes = await qgSvc.generate({ room: 2, level: 1 })
assert.equal(qgRes.source, 'smollm2')
assert.equal(qgRes.text, 'What project are you most proud of?')

// Fallback when worker throws
const failingQa = new QuestionAnsweringService(async () => { throw new Error('offline') })
const failingQg = new QuestionGenerationService(async () => { throw new Error('offline') })
assert.equal((await failingQa.answer({ userText: 'interview intro' })).source, 'fallback')
assert.equal((await failingQg.generate({ room: 2, level: 0 })).source, 'Practice bank')

// 3. Verify vendor AI runtime size + budget
const vendorBytes = fs
  .readdirSync('dist/vendor/ai')
  .reduce((sum, f) => sum + fs.statSync('dist/vendor/ai/' + f).size, 0)
const knownModelBytes = 182400492 + 24369971 + 3278902 // SmolLM2 Q4 + KittenTTS ONNX + voices.npz
assert.ok(vendorBytes + knownModelBytes < AI_BUDGET_BYTES, 'Total AI package must stay under 300 MB')
console.log(
  `AI package footprint: runtime ${(vendorBytes / 1048576).toFixed(1)} MB + models ${(knownModelBytes / 1048576).toFixed(1)} MB = ${((vendorBytes + knownModelBytes) / 1048576).toFixed(1)} MB (< 300 MB)`,
)

// 4. Browser E2E test of AI Buddy UI (PWA + responsive + fallback)
const server = createAppServer({ resolveDb: async () => null })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const base = 'http://127.0.0.1:' + server.address().port
let browser
try {
  browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome', headless: true })
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))

  await page.goto(base)
  const main = page.locator('main')
  await main.getByRole('button', { name: 'AI Buddy' }).click()
  await main.getByRole('button', { name: 'Start AI Conversation' }).click()
  await main.locator('.buddyPrompt').waitFor()
  await main.locator('[name=buddyInput]').fill('What should I say during an interview introduction?')
  await main.getByRole('button', { name: 'Send' }).click()
  await main.locator('.buddyMsg.ai').nth(1).waitFor()
  assert.match(await main.innerText(), /AI Buddy/)

  const overflow = await page.evaluate(() =>
    [...document.querySelectorAll('body *')]
      .filter((el) => el.getBoundingClientRect().right > innerWidth + 1)
      .map((el) => el.tagName + '.' + el.className),
  )
  assert.deepEqual(overflow, [])
  assert.deepEqual(errors, [])
  console.log('AI Buddy unit, fallback, size budget and browser E2E checks OK')
} finally {
  await browser?.close()
  await new Promise((r) => server.close(r))
}
