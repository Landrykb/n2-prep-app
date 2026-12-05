// The verb web (Elevation 4, issue #32): conjugation spot
// checks + assembly pinned against the bank's own examples.
import assert from 'node:assert/strict'
import { CORE_VERBS, conjugate, assemblePattern, verbWebFor } from '../src/lib/verbWeb.js'
import { grammarLessons } from '../src/data.js'

const byDict = Object.fromEntries(CORE_VERBS.map((v) => [v.dict, v]))

// Conjugation truth table (the traps included).
assert.equal(conjugate(byDict['行く'], 'te'), '行って') // not 行いて
assert.equal(conjugate(byDict['行く'], 'ta'), '行った')
assert.equal(conjugate(byDict['書く'], 'te'), '書いて')
assert.equal(conjugate(byDict['買う'], 'nai'), '買わない') // わ, not あ
assert.equal(conjugate(byDict['買う'], 'te'), '買って')
assert.equal(conjugate(byDict['食べる'], 'volitional'), '食べよう')
assert.equal(conjugate(byDict['食べる'], 'negBase'), '食べ')
assert.equal(conjugate(byDict['読む'], 'te'), '読んで')
assert.equal(conjugate(byDict['待つ'], 'ba'), '待てば')
assert.equal(conjugate(byDict['話す'], 'masu'), '話し')
assert.equal(conjugate(byDict['する'], 'ba'), 'すれば')
assert.equal(conjugate(byDict['する'], 'nai'), 'しない')

// Assembly against real lessons, incl. the two-slot pattern
// whose own example sentence uses 行く.
const find = (frag) => grammarLessons.find((l) => l.pattern.includes(frag))
assert.equal(assemblePattern(find('かねる'), byDict['書く']), '書きかねる')
assert.equal(assemblePattern(find('わけにはいかない'), byDict['行く']), '行くわけにはいかない')
assert.equal(assemblePattern(find('うにも'), byDict['行く']), '行こうにも行けない')
assert.equal(assemblePattern(find('ずにはいられない'), byDict['読む']), '読まずにはいられない')
assert.equal(assemblePattern(find('んばかりに'), byDict['読む']), '読まんばかりに')
assert.equal(assemblePattern(find('てまで'), byDict['買う']), '買ってまで')
assert.equal(assemblePattern(find('ばこそ'), byDict['話す']), '話せばこそ')
// Branch linkers belong to their branch: the noun branch's の
// and the na-adjective branch's な never leak into a verb row.
assert.equal(assemblePattern(find('わけがない'), byDict['食べる']), '食べるわけがない')
assert.equal(assemblePattern(find('わけではない'), byDict['食べる']), '食べるわけではない')

// Noun/adjective-only patterns stay out of the web.
const nounOnly = grammarLessons.find((l) => !String(l.form).includes('V'))
assert.equal(assemblePattern(nounOnly, byDict['書く']), null)

// Coverage: the same for every verb, and a real share of 165.
const counts = CORE_VERBS.map((v) => verbWebFor(v, grammarLessons).length)
assert.ok(counts.every((c) => c === counts[0]), `coverage is verb-independent: ${counts}`)
assert.ok(counts[0] >= 90, `the web covers a real share of the bank, got ${counts[0]}`)
// No assembled string may leak a spec token.
for (const v of CORE_VERBS) {
  for (const { assembled } of verbWebFor(v, grammarLessons)) {
    assert.ok(!assembled.includes('V-') && !assembled.includes('plain'), `clean assembly: ${assembled}`)
  }
}

console.log(`verbweb: conjugation + assembly checks passed; coverage ${counts[0]}/${grammarLessons.length}`)
