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

const DAKUTEN: Record<string, string> = { か: 'が', き: 'ぎ', く: 'ぐ', け: 'げ', こ: 'ご', さ: 'ざ', し: 'じ', す: 'ず', せ: 'ぜ', そ: 'ぞ', た: 'だ', ち: 'ぢ', つ: 'づ', て: 'で', と: 'ど', は: 'ば', ひ: 'び', ふ: 'ぶ', へ: 'べ', ほ: 'ぼ' }
const UNDAKUTEN = Object.fromEntries(Object.entries(DAKUTEN).map(([k, v]) => [v, k]))
const ROWS = ['あいうえお', 'かきくけこ', 'さしすせそ', 'たちつてと', 'なにぬねの', 'はひふへほ', 'まみむめも', 'やゆよ', 'らりるれろ', 'わをん']

function mutations(hira: string): string[] {
  const out = new Set()
  const chars = [...hira]
  chars.forEach((c, i) => {
    const swap = (nc: string) => out.add(chars.map((x, j) => (j === i ? nc : x)).join(''))
    if (DAKUTEN[c]) swap(DAKUTEN[c])
    if (UNDAKUTEN[c]) swap(UNDAKUTEN[c])
    if (c === 'っ') out.add(chars.filter((_, j) => j !== i).join(''))
    if ('ゃゅょ'.includes(c)) swap({ ゃ: 'や', ゅ: 'ゆ', ょ: 'よ' }[c])
    // same vowel, neighbouring row: せい -> てい, けい...
    for (let r = 0; r < ROWS.length; r++) {
      const idx = ROWS[r].indexOf(c)
      if (idx < 0) continue
      for (const dr of [-1, 1]) {
        const row = ROWS[r + dr]
        if (row && row[idx]) swap(row[idx])
      }
    }
  })
  // long vowel in or out
  if (hira.endsWith('う')) out.add(hira.slice(0, -1))
  else if (/[こそとのほもよろを]$/.test(hira)) out.add(hira + 'う')
  if (hira.endsWith('い') && hira.length > 1) out.add(hira.slice(0, -1))
  // sokuon before the last syllable, only where Japanese
  // allows it (before k, s, t, p rows)
  if (hira.length >= 2 && !hira.includes('っ')
    && 'かきくけこさしすせそたちつてとはひふへほぱぴぷぺぽ'.includes(hira.slice(-1))) {
    out.add(hira.slice(0, -1) + 'っ' + hira.slice(-1))
  }
  out.delete(hira)
  return [...out].filter((m) => m.length >= 1 && !m.startsWith('ん'))
}

/**
 * Four reading buttons for the mini quiz (issue #46):
 * the primary reading plus three wrong ways to read it.
 * Distractors come first from the pool (the sound
 * family's breaker readings, the real trap), then from
 * kana mutations of the correct reading. Deterministic
 * per seed so a re-render never reshuffles under a tap.
 */
export function readingOptions(kanji: string, on: string, kun: string, pool: string[] = [], seed = 0): { options: string[]; correctIndex: number; primary: string } | null {
  const accepted = acceptedReadings(on, kun)
  const primary = kataToHira(String(on || '').split('・')[0].trim())
    || accepted[0]
  if (!primary) return null
  let h = (seed >>> 0) || 0
  for (const ch of String(kanji)) h = (h * 31 + (ch.codePointAt(0) ?? 0)) >>> 0
  const rand = () => {
    h = (h * 1103515245 + 12345) >>> 0
    return h / 4294967296
  }
  const shuffle = (arr: string[]): string[] => {
    const a = [...arr]
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1))
      ;[a[i], a[j]] = [a[j], a[i]]
    }
    return a
  }
  const poolClean = [...new Set((pool || []).map((p) => kataToHira(String(p || '').trim())))]
    .filter((p) => p && !accepted.includes(p))
  // Distractor sources, widest last (owner screenshot,
  // 2026-12-22: a card for 座 arrived with only Show
  // answer, no buttons). A one-kana primary like ざ has
  // almost no mutations of its own, so the well ran dry
  // and the quiz silently vanished. Widen it: mutations
  // of every accepted reading (the KUN carries 座 here),
  // then the primary's own row family, plain and voiced,
  // with the primary's first kana swapped through it.
  const muts = mutations(primary).filter((m) => !accepted.includes(m))
  const otherMuts = accepted
    .filter((a) => a !== primary)
    .flatMap((a) => mutations(a))
    .filter((m) => !accepted.includes(m))
  const first = [...primary][0]
  const base = UNDAKUTEN[first] || first
  const row = ROWS.find((r) => r.includes(base)) || ''
  const rowFamily = [...row]
    .flatMap((c) => [c, DAKUTEN[c]].filter(Boolean))
    .filter((c) => c !== first)
    .map((c) => c + primary.slice([...primary][0].length))
    .filter((m) => !accepted.includes(m))
  const distractors: string[] = []
  for (const cand of [...shuffle(poolClean), ...shuffle(muts), ...shuffle(otherMuts), ...shuffle(rowFamily)]) {
    if (distractors.length >= 3) break
    if (!distractors.includes(cand)) distractors.push(cand)
  }
  if (distractors.length < 3) return null
  const options = shuffle([primary, ...distractors])
  return { options, correctIndex: options.indexOf(primary), primary }
}
