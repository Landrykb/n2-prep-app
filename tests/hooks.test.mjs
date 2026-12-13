// Memory hooks data validation (Elevation 1, issue #26).
// Pins: hooks.json parses; every key is a real kanjidb kanji
// with a component tree in its stroke shard; hooks are one
// short line; the make-up derivation (compact-tree mirror of
// card-render.py top_parts and src/lib/kanjiCards.js topParts)
// yields parts for every hooked kanji except atomic ones.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dataDir = join(root, 'public', 'data', 'kanjidb')
const hooks = JSON.parse(readFileSync(join(dataDir, 'hooks.json'), 'utf8'))
const index = JSON.parse(readFileSync(join(dataDir, 'index.json'), 'utf8'))
const byChar = new Map(index.map((r) => [r[0], r]))
const keys = Object.keys(hooks).filter((k) => !k.startsWith('_'))
assert.ok(keys.length >= 20, `expected a real first hook set, got ${keys.length}`)

const shardCache = new Map()
function treeFor(ch) {
  const row = byChar.get(ch)
  assert.ok(row, `hook key ${ch} must exist in the kanjidb index`)
  const cp = row[1]
  const shardName = cp.slice(0, 2)
  if (!shardCache.has(shardName)) {
    shardCache.set(shardName, JSON.parse(readFileSync(join(dataDir, 'strokes', `strokes-${shardName}.json`), 'utf8')))
  }
  return shardCache.get(shardName)[ch]?.tree || null
}

function topParts(tree) {
  if (!tree?.c?.length) return []
  const out = []
  for (const k of tree.c) {
    let g = k.e || ''
    if (!g) g = (k.c || []).map((c) => c.e || '').join('')
    if (!g) continue
    out.push(g)
    if (out.length >= 3) break
  }
  return out
}

let atomic = 0
for (const ch of keys) {
  const hook = hooks[ch]
  assert.equal(typeof hook, 'string', `${ch}: hook must be a string`)
  assert.ok(hook.length > 20 && hook.length <= 130, `${ch}: hook is one short line (${hook.length} chars)`)
  assert.ok(!hook.includes('—'), `${ch}: no em dashes in app copy (owner ruling, 2026-12-07)`)
  const tree = treeFor(ch)
  assert.ok(tree, `${ch}: hooked kanji must have a KanjiVG tree`)
  const parts = topParts(tree)
  if (!parts.length) atomic += 1
}
assert.ok(atomic <= 2, `at most a couple of atomic kanji in the set, got ${atomic}`)

// Part readings (owner, 2026-12-07: the strip named the parts
// but never said how they read). The rule, mirrored in
// kanjiCards.js partReading and card-render.py _part_reading:
// first ON reading, else first KUN with brackets unfolded.
const partReading = (row) => {
  const on = String(row?.[2] || '').split('・')[0].trim()
  if (on) return on
  return String(row?.[3] || '').split('・')[0].replace(/[()]/g, '').trim()
}
assert.equal(partReading(byChar.get('亦')), 'エキ', '亦 reads エキ')
assert.equal(partReading(byChar.get('夂')), 'チ', '夂 reads チ')
assert.equal(partReading(byChar.get('言')), 'ゲン', '言 reads ゲン')
for (const ch of keys) {
  for (const p of topParts(treeFor(ch))) {
    // The reading must resolve exactly when the part's
    // index row carries reading data. Pure-shape
    // components (业 inside 並, no index row) and radical
    // forms whose rows hold no readings (亻) legitimately
    // carry none; every part WITH data must surface it.
    if (p.length === 1 && byChar.has(p)) {
      const row = byChar.get(p)
      const hasData = Boolean(String(row[2] || '').trim() || String(row[3] || '').trim())
      assert.equal(partReading(row) !== '', hasData, `${ch}: part ${p} reading resolution must match its index data`)
    }
  }
}

console.log(`hooks: ${keys.length} checks passed (${atomic} atomic)`)
