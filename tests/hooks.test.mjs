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
  const tree = treeFor(ch)
  assert.ok(tree, `${ch}: hooked kanji must have a KanjiVG tree`)
  const parts = topParts(tree)
  if (!parts.length) atomic += 1
}
assert.ok(atomic <= 2, `at most a couple of atomic kanji in the set, got ${atomic}`)

console.log(`hooks: ${keys.length} checks passed (${atomic} atomic)`)
