// Card quiz grading (issue #43): the learner reads the
// kanji and answers in hiragana; the bot and the app deck
// grade it the same way. Mirror of src/lib/cardQuiz.js; keep in step.

export function kataToHira(s: string): string {
  return String(s || '').replace(/[ァ-ヶ]/g, (c) =>
    String.fromCharCode(c.charCodeAt(0) - 0x60),
  )
}

const ROMAJI: Record<string, string> = {
  kya: 'きゃ', kyu: 'きゅ', kyo: 'きょ',
  sha: 'しゃ', shu: 'しゅ', sho: 'しょ', shi: 'し',
  cha: 'ちゃ', chu: 'ちゅ', cho: 'ちょ', chi: 'ち', tsu: 'つ',
  nya: 'にゃ', nyu: 'にゅ', nyo: 'にょ',
  hya: 'ひゃ', hyu: 'ひゅ', hyo: 'ひょ',
  mya: 'みゃ', myu: 'みゅ', myo: 'みょ',
  rya: 'りゃ', ryu: 'りゅ', ryo: 'りょ',
  gya: 'ぎゃ', gyu: 'ぎゅ', gyo: 'ぎょ',
  ja: 'じゃ', ju: 'じゅ', jo: 'じょ', ji: 'じ',
  jya: 'じゃ', jyu: 'じゅ', jyo: 'じょ',
  bya: 'びゃ', byu: 'びゅ', byo: 'びょ',
  pya: 'ぴゃ', pyu: 'ぴゅ', pyo: 'ぴょ',
  fa: 'ふぁ', fi: 'ふぃ', fe: 'ふぇ', fo: 'ふぉ',
  ka: 'か', ki: 'き', ku: 'く', ke: 'け', ko: 'こ',
  sa: 'さ', si: 'し', su: 'す', se: 'せ', so: 'そ',
  ta: 'た', ti: 'ち', tu: 'つ', te: 'て', to: 'と',
  na: 'な', ni: 'に', nu: 'ぬ', ne: 'ね', no: 'の',
  ha: 'は', hi: 'ひ', fu: 'ふ', hu: 'ふ', he: 'へ', ho: 'ほ',
  ma: 'ま', mi: 'み', mu: 'む', me: 'め', mo: 'も',
  ya: 'や', yu: 'ゆ', yo: 'よ',
  ra: 'ら', ri: 'り', ru: 'る', re: 'れ', ro: 'ろ',
  wa: 'わ', wi: 'ゐ', we: 'ゑ', wo: 'を',
  ga: 'が', gi: 'ぎ', gu: 'ぐ', ge: 'げ', go: 'ご',
  za: 'ざ', zi: 'じ', zu: 'ず', ze: 'ぜ', zo: 'ぞ',
  da: 'だ', di: 'ぢ', du: 'づ', de: 'で', do: 'ど',
  ba: 'ば', bi: 'び', bu: 'ぶ', be: 'べ', bo: 'ぼ',
  pa: 'ぱ', pi: 'ぴ', pu: 'ぷ', pe: 'ぺ', po: 'ぽ',
  a: 'あ', i: 'い', u: 'う', e: 'え', o: 'お',
}

export function romajiToHira(input: string): string | null {
  let s = String(input || '')
    .toLowerCase()
    .replace(/[āâ]/g, 'aa').replace(/[īî]/g, 'ii')
    .replace(/[ūû]/g, 'uu').replace(/[ēê]/g, 'ei')
    .replace(/[ōô]/g, 'ou')
    .replace(/[\s\-'’]/g, '')
  let out = ''
  let i = 0
  while (i < s.length) {
    const rest = s.slice(i)
    // sokuon: doubled consonant or tch
    if (/^tch/.test(rest)) { out += 'っ'; i += 1; continue }
    if (/^([bcdfghjklmpqrstvwxz])\1/.test(rest)) { out += 'っ'; i += 1; continue }
    // n: ん before a consonant (not y) or at the end; nn -> ん
    if (rest[0] === 'n' && (rest.length === 1 || !/[aiueoy]/.test(rest[1]))) {
      out += 'ん'
      i += rest[1] === 'n' ? 2 : 1
      continue
    }
    if (rest[0] === 'm' && /^[mpb]/.test(rest[1] || '')) { out += 'ん'; i += 1; continue }
    let matched = false
    for (const len of [3, 2, 1]) {
      const key = rest.slice(0, len)
      if (ROMAJI[key]) { out += ROMAJI[key]; i += len; matched = true; break }
    }
    if (!matched) return null
  }
  return out
}

/** Every hiragana form that counts as reading this kanji. */
export function acceptedReadings(on: string, kun: string): string[] {
  const forms = new Set<string>()
  for (const r of String(on || '').split('・')) {
    const h = kataToHira(r.trim())
    if (h) forms.add(h)
  }
  for (const r of String(kun || '').split('・')) {
    const clean = r.trim().replace(/^-/, '')
    if (!clean) continue
    const full = clean.replace(/[()]/g, '')
    const stem = clean.replace(/\([^)]*\)/g, '')
    if (full) forms.add(kataToHira(full))
    if (stem) forms.add(kataToHira(stem))
  }
  return [...forms]
}

function variants(hira: string): string[] {
  const out = new Set([hira])
  const swaps: Array<[RegExp, string]> = [
    [/おう/g, 'おお'], [/おお/g, 'おう'],
    [/ょう/g, 'ょお'], [/ょお/g, 'ょう'],
    [/えい/g, 'ええ'], [/ええ/g, 'えい'],
    [/じ/g, 'ぢ'], [/ぢ/g, 'じ'],
    [/ず/g, 'づ'], [/づ/g, 'ず'],
  ]
  for (const [re, rep] of swaps) {
    if (re.test(hira)) out.add(hira.replace(re, rep))
  }
  return [...out]
}

/**
 * Grade a typed reading. Hiragana is the asked form;
 * katakana normalises to it, and romaji converts, so a
 * keyboard slip never marks a known reading wrong.
 */
export function gradeReading(answer: string, on: string, kun: string): { correct: boolean; normalized: string; accepted: string[] } {
  const raw = String(answer || '').trim()
  const accepted = acceptedReadings(on, kun)
  if (!raw) return { correct: false, normalized: '', accepted }
  let hira = null
  if (/[a-zA-Zāīūēōâîûêô]/.test(raw)) hira = romajiToHira(raw)
  else hira = kataToHira(raw.replace(/[\s・]/g, ''))
  if (!hira) return { correct: false, normalized: raw, accepted }
  const correct = variants(hira).some((v) => accepted.includes(v))
  return { correct, normalized: hira, accepted }
}
