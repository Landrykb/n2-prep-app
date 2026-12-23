// Generate public/data/kanjidb/card-words.json: the
// everyday words a kanji lives in, for the Telegram
// explain reply (owner, 2026-12-23: more common
// examples, the words you actually meet, like 証明書
// and 納税証明書, not one word from the deck gloss).
//
// Source: the JMdict COMMON subset (jmdict-eng-common,
// JMdict — EDRDG, CC BY-SA), the same cache the bot
// gloss build reads. Every entry there is editorially
// common; ranking inside it prefers words the kanji
// leads (its compounds), shorter first, then JMdict
// order, and fills any remaining slots with words the
// kanji sits inside. Up to 4 per kanji.
//
// Run: node scripts/build-card-words.mjs
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repo = join(here, '..')
const cachePath = resolve(here, '../../wordsdb-cache/jmdict-eng-common-3.6.2.json')
const jm = JSON.parse(readFileSync(cachePath, 'utf8'))

const byKanji = new Map()
const push = (ch, item, leads) => {
  if (!byKanji.has(ch)) byKanji.set(ch, { lead: [], inside: [] })
  byKanji.get(ch)[leads ? 'lead' : 'inside'].push(item)
}
let seq = 0
for (const w of jm.words) {
  seq += 1
  const gloss = w.sense?.[0]?.gloss?.find((g) => g.lang === 'eng')?.text ?? ''
  if (!gloss) continue
  for (const k of w.kanji ?? []) {
    const word = k.text
    if (word.length < 2 || word.length > 6) continue
    const reading = (w.kana ?? []).find((r) => !r.appliesToKanji || r.appliesToKanji.includes('*') || r.appliesToKanji.includes(word))?.text
      ?? w.kana?.[0]?.text ?? ''
    if (!reading) continue
    const g = gloss.length > 42 ? gloss.slice(0, 42).replace(/\s+\S*$/, '') : gloss
    // Rank: a form JMdict itself flags common first,
    // then shorter, then JMdict order. The flag is what
    // keeps ateji curiosities below the words a resident
    // actually meets.
    const item = [word, reading, g, k.common ? 0 : 1, seq]
    const chars = [...new Set([...word].filter((c) => c >= '一' && c <= '鿿'))]
    for (const ch of chars) push(ch, item, word.startsWith(ch))
  }
}
const words = {}
for (const [ch, { lead, inside }] of byKanji) {
  const byRank = (a, b) => (a[3] - b[3]) || (a[0].length - b[0].length) || (a[4] - b[4])
  lead.sort(byRank)
  inside.sort(byRank)
  const seen = new Set()
  const seenSense = new Set()
  const out = []
  for (const item of [...lead, ...inside]) {
    // One spelling per sense: 暮し and 暮す are the
    // same word wearing different okurigana.
    const senseKey = `${item[1]}|${item[2]}`
    if (seen.has(item[0]) || seenSense.has(senseKey)) continue
    seen.add(item[0])
    seenSense.add(senseKey)
    out.push(item.slice(0, 3))
    if (out.length >= 4) break
  }
  if (out.length) words[ch] = out
}
const out = {
  _meta: {
    generatedBy: 'scripts/build-card-words.mjs',
    method: 'JMdict common subset; kanji-led compounds first, shorter first, then JMdict order; up to 4 everyday words per kanji',
    entries: Object.keys(words).length,
  },
  words,
}
writeFileSync(join(repo, 'public', 'data', 'kanjidb', 'card-words.json'), JSON.stringify(out))
console.log(`card-words: ${out._meta.entries} kanji`)
