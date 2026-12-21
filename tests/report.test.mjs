import assert from 'node:assert/strict'
import { reportData, reportHtml, sessionCsv } from '../dist/report.js'

const log = [
  { room: 2, level: 2, anxiety: 0, confidence10: 9, comfort: 2, confidence: 2,
    participation: 9, stats: { windows: 10, flagged: 1, seconds: 30 }, prompt: 'Hi, there', at: 5, completed: true },
  { room: 2, level: 1, comfort: 2, confidence: 1, at: 3 },
  { room: 2, level: 0, anxiety: 7, confidence10: 3, participation: 5,
    stats: { windows: 10, flagged: 5, seconds: 30 }, at: 1, prompt: '=A1', completed: false },
]
const data = reportData(log)
assert.deepEqual(data.clips, [50, null, 10])
assert.deepEqual(data.confidence, [3, undefined, 9])
assert.deepEqual(data.anxiety, [7, undefined, 0])
assert.equal(data.participation, 7)
assert.equal(data.completed, 1)
assert.equal(data.scenarios[0].clips, '-40 pp')
assert.equal(data.scenarios[0].confidence, '+6 pts')
const csv = sessionCsv(log, [], [])
assert.match(csv, /"Hi, there"/)
assert.match(csv, /"'=A1"/)
assert.equal(csv.split('\r\n').length, 4)
const html = reportHtml({ log }, String, String)
assert.doesNotMatch(html, /NaN|Infinity/)
assert.ok(!html.includes(' checked'))
console.log('Progress trends preserve missing scores, count completions and escape CSV cells')
