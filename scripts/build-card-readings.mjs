// Generate public/data/kanjidb/card-readings.json: the
// readings the Telegram card quiz grades against (issue
// #43). The app deck reads the index row it already has;
// the bot fetches this compact map from the app origin,
// the sound-keys pattern. Shape: { kanji: [on, kun] }.
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dataDir = join(root, 'public', 'data', 'kanjidb')
const index = JSON.parse(readFileSync(join(dataDir, 'index.json'), 'utf8'))

const readings = {}
for (const row of index) {
  const [ch, , on, kun] = row
  if (!on && !kun) continue
  readings[ch] = [on || '', kun || '']
}

const out = {
  _meta: {
    generatedBy: 'scripts/build-card-readings.mjs',
    method: 'index.json on/kun per kanji, for card quiz grading',
    entries: Object.keys(readings).length,
  },
  readings,
}
writeFileSync(join(dataDir, 'card-readings.json'), JSON.stringify(out))
console.log(`card-readings: ${out._meta.entries} entries`)
