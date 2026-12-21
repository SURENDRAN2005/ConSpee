import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { personalModel, questionModel } from '../dist/inference.js'
import { candidates, topicOf, validQuestion } from '../dist/questions.js'
import { sources, policy } from '../dist/features.js'
import { loadPersonal, loadQuestions, question, fuseUserState, dualLoopDecide, decideAdaptation, rankRooms, rooms } from '../dist/coach.js'

const read = async name => (await readFile('dist/' + name + '.f16')).buffer
const ref = JSON.parse(await readFile('tests/personal-reference.json', 'utf8'))
function near(actual, expected, tolerance = 0.006) {
  assert.equal(actual.length, expected.length)
  const error = Math.max(...actual.map((x, i) => Math.abs(x - expected[i])))
  assert.ok(error < tolerance, 'PyTorch comparison failed at ' + error)
}
const net = personalModel(await read('personal'))
const inputs = [0, 256, 320, 384].map((offset, i) => ref.inputs.slice(offset, offset + (i ? 64 : 256)))
const state = net.fuse(inputs, ref.mask)
near(state.Z, ref.z)
near(state.alpha, ref.alpha)
near(rooms.map(({ i }) => net.score(state.Z, i)), ref.scores)
const result = net.update(ref.row)
near(result.userState, ref.h)
near(result.logits, ref.actions, 0.02)
const decoder = questionModel(await read('questions'))
near(decoder.start(ref.z, ref.context)(1), ref.first, 0.03)
console.log('Browser fusion, ranking, GRU and four-layer decoder match PyTorch reference')

await loadPersonal(read)
await loadQuestions(async () => new ArrayBuffer(3))
assert.equal(question({}, 2, 1).source, 'Practice bank')
await loadQuestions(read)
assert.deepEqual(fuseUserState({ check: { available: false } }).Z, Array(128).fill(0))
assert.equal(fuseUserState({ check: { stress: false, confidence: 0 } }).alpha.P, 1)
assert.equal(fuseUserState({ log: [{ stats: { windows: 0 } }] }).alpha.S, 0)
assert.deepEqual(sources({ log: [{ room: 2 }] }).mask, [false, false, false, true])
assert.equal(rankRooms({ goal: 2, role: 2, check: { stress: true } })[0].i, 2)
assert.equal(topicOf('I built a project at university'), 1)
assert.equal(topicOf('Unrecognised private words'), 0)
for (const { i } of rooms) {
  for (let level = 0; level < 3; level++) {
    for (const topic of [0, 1, 4, 6]) {
      const d = { role: 0, log: [{ room: i, topic }] }
      const first = question(d, i, level)
      assert.equal(first.source, 'Guided question')
      assert.ok(validQuestion(first.text, candidates(i, level, 0, topic), level))
      d.log[0].prompt = first.text
      assert.notEqual(question(d, i, level).text, first.text)
    }
  }
}
assert.ok(!validQuestion('Unknown text?', candidates(2, 0, 0), 0))
const ready = { level: 1, comfort: 2, anxiety: 2, confidence: 10, participation: 10,
  completed: true, preference: 'more', avoidance: false, speechPerf: 1 }
assert.equal(dualLoopDecide(ready).next, 2)
for (const key of ['comfort', 'anxiety', 'confidence', 'participation', 'completed', 'preference', 'avoidance']) {
  assert.notEqual(policy({ ...ready, [key]: null }), 2, key)
}
assert.ok(dualLoopDecide({ ...ready, preference: 'pause' }).paused)
assert.ok(dualLoopDecide({ ...ready, anxiety: 9 }).paused)
assert.equal(dualLoopDecide({ ...ready, preference: 'same' }).next, 1)
assert.equal(decideAdaptation(1, 2, 2, { windows: 0 }, null, ready).next, 1)
assert.equal(dualLoopDecide({ ...ready, avoidance: true }).next, 0)
const previous = dualLoopDecide(ready).userState
assert.notDeepEqual(dualLoopDecide({ ...ready, prevState: previous }).userState, previous)
console.log('Masked features, prompt safety, answer topics, fallback and comfort gates OK')
