// Just ask drills (Elevation 2, issue #28): data validity +
// the shared day rule the planner and the session both use.
import assert from 'node:assert/strict'
import { justAskSets } from '../src/data/justAsk.js'
import { biteKindForDate, pickJustAskForDate } from '../src/lib/session.js'

assert.ok(justAskSets.length >= 15, `a real first bank, got ${justAskSets.length}`)
const ids = new Set()
for (const s of justAskSets) {
  assert.ok(s.id && !ids.has(s.id), `unique id ${s.id}`)
  ids.add(s.id)
  assert.ok(s.en && s.scenario && s.question && s.why, `${s.id}: en/scenario/question/why present`)
  assert.ok(['N3', 'N2'].includes(s.level), `${s.id}: level ${s.level}`)
  assert.equal(s.options.length, 3, `${s.id}: three candidates`)
  const seen = new Set()
  for (const o of s.options) {
    assert.ok(o.jp && o.reading, `${s.id}: option carries jp + reading`)
    const key = `${o.jp}|${o.reading}`
    assert.ok(!seen.has(key), `${s.id}: no duplicate option ${key}`)
    seen.add(key)
  }
  assert.ok(s.correct >= 0 && s.correct < s.options.length, `${s.id}: correct in range`)
  assert.ok(s.question.startsWith('Just ask'), `${s.id}: the explanation is the one question`)
}

// The day rule: deterministic, both kinds occur, and the pick
// is stable within a day.
const kinds = new Set()
for (let d = 1; d <= 28; d++) {
  const date = `2026-12-${String(d).padStart(2, '0')}`
  const kind = biteKindForDate(date)
  assert.ok(kind === 'listening' || kind === 'justask', `kind for ${date}`)
  assert.equal(biteKindForDate(date), kind, 'deterministic')
  kinds.add(kind)
  const a = pickJustAskForDate(date)
  assert.equal(pickJustAskForDate(date), a, 'stable pick')
  assert.ok(justAskSets.includes(a), 'pick comes from the bank')
}
assert.equal(kinds.size, 2, 'both bite kinds occur across a month')

console.log(`justask: ${justAskSets.length} sets + day-rule checks passed`)
