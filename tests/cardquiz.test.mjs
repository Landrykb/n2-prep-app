// Card quiz grading (issue #43): hiragana answers, katakana
// normalised, romaji converted, ON and KUN both count,
// okurigana stem or full form both count.
import assert from 'node:assert/strict'
import { gradeReading, romajiToHira, acceptedReadings } from '../src/lib/cardQuiz.js'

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

console.log('cardquiz: grading checks passed')
