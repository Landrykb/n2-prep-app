// Sound keys: the phonetic-component families behind the
// kanji cards (owner, 2026-12-14, from the KanKey reel:
// "almost 600 share a reading with one of their parts.
// It's a hint, not a rule.").
//
// For every kanji whose KanjiVG tree marks a top-level part
// as phonetic (kvg:phon), group it with the other kanji
// sharing that part. The family's reading is the mode
// primary ON reading among its common (jōyō, grade != null)
// members. A member "keeps" the sound when its own primary
// ON is the family reading; it "breaks" the hint when its
// primary ON is something else (情 in the 青 family: mostly
// ジョウ). An entry is emitted only when at least two common
// mates keep the sound, so the card's family row always
// shows a real pattern, never a coincidence.
//
// Output: public/data/kanjidb/sound-keys.json
//   { _meta, keys: { <kanji>: { part, reading, members,
//     breakers: [{g, r}], selfBreaks } } }
// Consumed by the app deck (kanjiCards.js), the Telegram
// card renderer (card-render.py) and the bot caption hint
// (reader-bot). Regenerate with: node scripts/build-sound-keys.mjs
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dataDir = join(root, 'public', 'data', 'kanjidb')

const index = JSON.parse(readFileSync(join(dataDir, 'index.json'), 'utf8'))
// row: [char, cp, on, kun, meaning, strokes, freq, grade, jlpt, radical]
const byChar = new Map(index.map((r) => [r[0], r]))
const primaryOn = (ch) => String(byChar.get(ch)?.[2] || '').split('・')[0].trim()
const isCommon = (ch) => byChar.get(ch)?.[7] != null
const freqRank = (ch) => byChar.get(ch)?.[6] ?? Number.MAX_SAFE_INTEGER

// phonetic part per kanji, from the stroke-shard trees
const phoneticOf = new Map()
for (const file of readdirSync(join(dataDir, 'strokes'))) {
  if (!file.endsWith('.json')) continue
  const shard = JSON.parse(readFileSync(join(dataDir, 'strokes', file), 'utf8'))
  for (const [ch, entry] of Object.entries(shard)) {
    const kids = entry?.tree?.c || []
    const ph = kids.find((k) => k.ph)
    if (!ph) continue
    let part = ph.e || ''
    if (!part) part = (ph.c || []).map((c) => c.e || '').join('')
    if (part.length === 1 && byChar.has(part)) phoneticOf.set(ch, part)
  }
}

// group kanji by their phonetic part
const groups = new Map()
for (const [ch, part] of phoneticOf) {
  if (!groups.has(part)) groups.set(part, [])
  groups.get(part).push(ch)
}

const keys = {}
for (const [part, mates] of groups) {
  const common = mates.filter(isCommon)
  if (common.length < 3) continue
  // family reading: mode primary ON among common mates;
  // ties break toward the part's own primary ON, then by
  // the summed frequency rank of the kanji carrying it.
  const tally = new Map()
  for (const ch of common) {
    const r = primaryOn(ch)
    if (!r) continue
    const t = tally.get(r) || { count: 0, freq: 0 }
    t.count += 1
    t.freq += Math.min(freqRank(ch), 10000)
    tally.set(r, t)
  }
  if (!tally.size) continue
  const partOn = primaryOn(part)
  const reading = [...tally.entries()].sort((a, b) =>
    b[1].count - a[1].count ||
    (b[0] === partOn) - (a[0] === partOn) ||
    a[1].freq - b[1].freq,
  )[0][0]
  const keepers = common
    .filter((ch) => primaryOn(ch) === reading)
    .sort((a, b) => freqRank(a) - freqRank(b))
  const breakersAll = common
    .filter((ch) => primaryOn(ch) && primaryOn(ch) !== reading)
    .sort((a, b) => freqRank(a) - freqRank(b))
  for (const ch of mates) {
    const members = keepers.filter((m) => m !== ch).slice(0, 6)
    if (members.length < 2) continue
    keys[ch] = {
      part,
      reading,
      members: members.join(''),
      breakers: breakersAll
        .filter((b) => b !== ch)
        .slice(0, 2)
        .map((g) => ({ g, r: primaryOn(g) })),
      selfBreaks: primaryOn(ch) !== reading,
    }
  }
}

const out = {
  _meta: {
    generatedBy: 'scripts/build-sound-keys.mjs',
    method:
      'phonetic part from KanjiVG tree (kvg:phon); family reading = mode primary ON among common (grade != null) mates; keepers share it as primary ON, breakers do not; entry needs >= 2 common keepers besides self',
    entries: Object.keys(keys).length,
  },
  keys,
}
writeFileSync(join(dataDir, 'sound-keys.json'), JSON.stringify(out))
console.log(`sound-keys: ${Object.keys(keys).length} entries written`)
for (const ch of ['晴', '情', '証', '療', '談', '変', '抱']) {
  console.log(ch, JSON.stringify(keys[ch] || null))
}
