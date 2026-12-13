// Sound keys data validation (issue #40). Pins the generated
// sound-keys.json against its sources: every entry's part is
// the kanji's phonetic component in the KanjiVG tree, every
// member is a common kanji sharing that part with the family
// reading as its primary ON, every breaker shares the part
// but reads differently first, and the reel's own examples
// resolve exactly (青 family with 情 the breaker; 証 breaking
// its own 正 family; 談 and 変 honestly absent).
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dataDir = join(root, 'public', 'data', 'kanjidb')
const { keys } = JSON.parse(readFileSync(join(dataDir, 'sound-keys.json'), 'utf8'))
const index = JSON.parse(readFileSync(join(dataDir, 'index.json'), 'utf8'))
const byChar = new Map(index.map((r) => [r[0], r]))
const primaryOn = (ch) => String(byChar.get(ch)?.[2] || '').split('・')[0].trim()
const isCommon = (ch) => byChar.get(ch)?.[7] != null

const phoneticOf = new Map()
for (const file of readdirSync(join(dataDir, 'strokes'))) {
  if (!file.endsWith('.json')) continue
  const shard = JSON.parse(readFileSync(join(dataDir, 'strokes', file), 'utf8'))
  for (const [ch, entry] of Object.entries(shard)) {
    const ph = (entry?.tree?.c || []).find((k) => k.ph)
    if (!ph) continue
    let part = ph.e || ''
    if (!part) part = (ph.c || []).map((c) => c.e || '').join('')
    if (part.length === 1 && byChar.has(part)) phoneticOf.set(ch, part)
  }
}

const entries = Object.entries(keys)
assert.ok(entries.length >= 300, `expected a real sound-key set, got ${entries.length}`)

for (const [ch, k] of entries) {
  assert.equal(phoneticOf.get(ch), k.part, `${ch}: part ${k.part} must be its phonetic component`)
  assert.ok(k.members.length >= 2, `${ch}: family row needs at least two keepers`)
  assert.ok(!k.members.includes(ch), `${ch}: never its own family member`)
  for (const m of k.members) {
    assert.equal(phoneticOf.get(m), k.part, `${ch}: member ${m} must share the part`)
    assert.equal(primaryOn(m), k.reading, `${ch}: member ${m} must keep the family reading first`)
    assert.ok(isCommon(m), `${ch}: member ${m} must be a common kanji`)
  }
  for (const b of k.breakers) {
    assert.equal(phoneticOf.get(b.g), k.part, `${ch}: breaker ${b.g} must share the part`)
    assert.equal(primaryOn(b.g), b.r, `${ch}: breaker ${b.g} shows its real primary reading`)
    assert.notEqual(b.r, k.reading, `${ch}: breaker ${b.g} must actually break the hint`)
  }
  assert.equal(k.selfBreaks, primaryOn(ch) !== k.reading, `${ch}: selfBreaks must match its own primary reading`)
}

// The reel's examples, from our own data.
assert.equal(keys['晴'].part, '青')
assert.equal(keys['晴'].reading, 'セイ')
assert.ok(keys['晴'].members.includes('清') && keys['晴'].members.includes('静'))
assert.deepEqual(keys['晴'].breakers, [{ g: '情', r: 'ジョウ' }], '情 is the 青 family breaker')
assert.equal(keys['情'].selfBreaks, true, '情 breaks its own family hint')
assert.equal(keys['証'].selfBreaks, true, '証 reads ショウ inside the セイ family')
assert.ok(keys['抱'].members.includes('泡'), 'the 包 quiz set resolves')
assert.equal(keys['談'], undefined, '談 has no honest family row (炎 does not predict ダン)')
assert.equal(keys['変'], undefined, '変 has no sound part at all')

console.log(`soundkeys: ${entries.length} entries validated`)
