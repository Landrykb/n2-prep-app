// Card quiz grading (issue #43): hiragana answers, katakana
// normalised, romaji converted, ON and KUN both count,
// okurigana stem or full form both count.
import assert from 'node:assert/strict'
import { gradeReading, romajiToHira, acceptedReadings, readingOptions } from '../src/lib/cardQuiz.js'

// 類 ON ルイ KUN たぐ(い)
assert.equal(gradeReading('るい', 'ルイ', 'たぐ(い)').correct, true)
assert.equal(gradeReading('ルイ', 'ルイ', 'たぐ(い)').correct, true, 'katakana normalises')
assert.equal(gradeReading('rui', 'ルイ', 'たぐ(い)').correct, true, 'romaji converts')
assert.equal(gradeReading('たぐい', 'ルイ', 'たぐ(い)').correct, true, 'kun full form')
assert.equal(gradeReading('たぐ', 'ルイ', 'たぐ(い)').correct, true, 'kun stem')
assert.equal(gradeReading('る', 'ルイ', 'たぐ(い)').correct, false)
assert.equal(gradeReading('sort', 'ルイ', 'たぐ(い)').correct, false)
assert.equal(gradeReading('', 'ルイ', 'たぐ(い)').correct, false)

// 晴 ON セイ KUN は(れる)・は(れ)
assert.equal(gradeReading('せい', 'セイ', 'は(れる)・は(れ)').correct, true)
assert.equal(gradeReading('sei', 'セイ', 'は(れる)・は(れ)').correct, true)
assert.equal(gradeReading('はれる', 'セイ', 'は(れる)・は(れ)').correct, true)
assert.equal(gradeReading('はれ', 'セイ', 'は(れる)・は(れ)').correct, true)

// long vowels and sokuon in romaji
assert.equal(romajiToHira('toukyou'), 'とうきょう')
assert.equal(romajiToHira('gakkou'), 'がっこう')
assert.equal(romajiToHira('sensei'), 'せんせい')
assert.equal(romajiToHira('shinbun'), 'しんぶん')
assert.equal(romajiToHira('matcha'), 'まっちゃ')
assert.equal(romajiToHira('ryuugaku'), 'りゅうがく')
assert.equal(gradeReading('しょう', 'ショウ', 'あかし').correct, true)
assert.equal(gradeReading('shou', 'ショウ', 'あかし').correct, true)
assert.equal(gradeReading('shoo', 'ショウ', 'あかし').correct, true, 'oo long vowel variant')

// multiple ON readings: 情 ジョウ・セイ
assert.equal(gradeReading('じょう', 'ジョウ・セイ', 'なさ(け)').correct, true)
assert.equal(gradeReading('せい', 'ジョウ・セイ', 'なさ(け)').correct, true)
assert.deepEqual(acceptedReadings('ジョウ・セイ', 'なさ(け)'), ['じょう', 'せい', 'なさけ', 'なさ'])

// Mini quiz options (issue #46): four buttons, one right,
// breaker readings lead the traps, no accepted reading
// ever appears as a distractor, deterministic per seed.
const sei = readingOptions('晴', 'セイ', 'は(れる)', ['ジョウ'], 1)
assert.equal(sei.options.length, 4)
assert.equal(sei.options[sei.correctIndex], 'せい')
assert.ok(sei.options.includes('じょう'))
assert.equal(new Set(sei.options).size, 4)
for (const opt of sei.options) {
  if (opt !== 'せい') assert.equal(gradeReading(opt, 'セイ', 'は(れる)').correct, false)
}
assert.deepEqual(readingOptions('晴', 'セイ', 'は(れる)', ['ジョウ'], 1), sei)
const rui = readingOptions('類', 'ルイ', 'たぐい', [], 10)
assert.equal(rui.options[rui.correctIndex], 'るい')
assert.ok(!rui.options.some((o) => o.startsWith('ん')))
const kou = readingOptions('行', 'コウ・ギョウ', 'い(く)・おこな(う)', [], 2)
assert.ok(!kou.options.includes('ぎょう'))
assert.equal(readingOptions('x', '', '', [], 1), null)

console.log('cardquiz: grading checks passed')

// One-kana ON with an empty breaker pool still gets its
// four buttons (owner screenshot, 2026-12-22: 座 arrived
// with only Show answer).
const za = readingOptions('座', 'ザ', 'すわ(る)', [], 11)
assert.ok(za, '座 options exist')
assert.equal(za.options.length, 4)
assert.equal(za.options[za.correctIndex], 'ざ')
assert.ok(!za.options.filter((o, i) => i !== za.correctIndex).includes('すわる'))
console.log('cardquiz: za regression ok')
