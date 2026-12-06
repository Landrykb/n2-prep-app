// The verb web (Elevation 4, issue #32): one core verb run
// through every grammar pattern it can carry. The 165 lessons
// already declare their attachment in `form` ("V-masu-stem +
// かねる", "V-volitional + うにも + V-negative + ない") — this
// module conjugates a verb into the required stems and
// assembles the pattern from the lesson's own spec. A lesson
// whose form carries no verb slot stays out of the web, and
// the coverage count is printed on the surface, honestly.

export const CORE_VERBS = [
  { dict: '食べる', reading: 'たべる', kind: 'ichidan', meaning: 'to eat' },
  { dict: '書く', reading: 'かく', kind: 'ku', meaning: 'to write' },
  { dict: '行く', reading: 'いく', kind: 'ku-iku', meaning: 'to go' },
  { dict: '話す', reading: 'はなす', kind: 'su', meaning: 'to speak' },
  { dict: '買う', reading: 'かう', kind: 'u', meaning: 'to buy' },
  { dict: '待つ', reading: 'まつ', kind: 'tsu', meaning: 'to wait' },
  { dict: '読む', reading: 'よむ', kind: 'mu', meaning: 'to read' },
  { dict: 'する', reading: 'する', kind: 'suru', meaning: 'to do' },
]

// Godan rows by final kana: [a, i, u, e, o, te-link, ta-link]
const GODAN = {
  ku: ['か', 'き', 'く', 'け', 'こ', 'いて', 'いた'],
  gu: ['が', 'ぎ', 'ぐ', 'げ', 'ご', 'いで', 'いだ'],
  su: ['さ', 'し', 'す', 'せ', 'そ', 'して', 'した'],
  tsu: ['た', 'ち', 'つ', 'て', 'と', 'って', 'った'],
  ru: ['ら', 'り', 'る', 'れ', 'ろ', 'って', 'った'],
  u: ['わ', 'い', 'う', 'え', 'お', 'って', 'った'],
  nu: ['な', 'に', 'ぬ', 'ね', 'の', 'んで', 'んだ'],
  bu: ['ば', 'び', 'ぶ', 'べ', 'ぼ', 'んで', 'んだ'],
  mu: ['ま', 'み', 'む', 'め', 'も', 'んで', 'んだ'],
}

/** Conjugate a core verb into a named stem:
 *  dict | masu | te | ta | nai | negBase | volitional | ba
 *  (+ potentialNai / volitionalStem for the one two-slot lesson) */
export function conjugate(verb, stem) {
  const d = verb.dict
  if (stem === 'dict') return d
  if (verb.kind === 'suru') {
    return { masu: 'し', te: 'して', ta: 'した', nai: 'しない', negBase: 'せ', volitional: 'しよう', ba: 'すれば', potentialNai: 'できない', volitionalStem: 'しよ' }[stem]
  }
  if (verb.kind === 'ichidan') {
    const s = d.slice(0, -1)
    return { masu: s, te: `${s}て`, ta: `${s}た`, nai: `${s}ない`, negBase: s, volitional: `${s}よう`, ba: `${s}れば`, potentialNai: `${s}られない`, volitionalStem: `${s}よ` }[stem]
  }
  const row = GODAN[verb.kind === 'ku-iku' ? 'ku' : verb.kind]
  const base = d.slice(0, -1)
  const [a, i, , e, o, teLink, taLink] = row
  const te = verb.kind === 'ku-iku' ? `${base}って` : `${base}${teLink}`
  const ta = verb.kind === 'ku-iku' ? `${base}った` : `${base}${taLink}`
  return {
    masu: `${base}${i}`,
    te,
    ta,
    nai: `${base}${a}ない`,
    negBase: `${base}${a}`,
    volitional: `${base}${o}う`,
    ba: `${base}${e}ば`,
    potentialNai: `${base}${e}ない`,
    volitionalStem: `${base}${o}`,
  }[stem]
}

/** Which stem a form segment asks for (order matters). */
function stemOfSegment(seg) {
  if (/V-ば/.test(seg)) return 'ba'
  if (/volitional/.test(seg)) return 'volitional'
  if (/negative-stem|ない-stem/.test(seg)) return 'negBase'
  if (/negative|ない/.test(seg)) return 'nai'
  if (/masu-stem/.test(seg)) return 'masu'
  if (/V-te/.test(seg)) return 'te'
  if (/past/.test(seg)) return 'ta'
  if (/dictionary|plain/.test(seg)) return 'dict'
  return null
}

/**
 * Assemble a lesson's pattern around a verb, from the lesson's
 * own `form` spec. Returns null when the form carries no verb
 * slot (noun/adjective patterns stay out of the web).
 */
export function assemblePattern(lesson, verb) {
  // Hand-checked exception: the 〜うにも〜ない lesson's form spec
  // says "V-negative" for its second slot, but its own example
  // （行こうにも行けない) proves the slot is the negative
  // POTENTIAL — "even if I try, I cannot". The example sentence
  // is the ground truth; the spec is a simplification.
  if (lesson?.pattern === '〜うにも〜ない') {
    return `${conjugate(verb, 'volitionalStem')}うにも${conjugate(verb, 'potentialNai')}`
  }
  const form = String(lesson?.form || '')
  if (!form.includes('V')) return null
  // Split on ' + ' (spaced): branch linkers inside the host
  // alternatives use a bare '+' ("na-adj+な / N+の + わけがない")
  // and must not be mistaken for segment joins.
  const parts = form.split(' + ').map((s) => s.trim()).filter(Boolean)
  const out = []
  let usedVerb = false
  for (let pi = 0; pi < parts.length; pi++) {
    const rawSeg = parts[pi]
    let seg = rawSeg
    if (seg.includes('/')) {
      const alts = seg.split('/').map((s) => s.trim())
      seg = alts.find((a) => a.includes('V')) ?? alts[0]
    }
    if (seg.includes('V')) {
      let stem = stemOfSegment(seg)
      if (!stem) return null
      // The bank's "negative stem" is the classical negative
      // base (読ま, 食べ, せ): the suffix itself carries the
      // ざる / ず / ん that completes it, so the verb
      // contributes the bare base for all three.
      const conj = conjugate(verb, stem)
      if (!conj) return null
      seg = seg.replace(/V-plain past|V-[^\s/]+/, conj)
      if (seg.includes('V')) return null // a slot we could not fill
      usedVerb = true
    }
    out.push(seg)
  }
  if (!usedVerb) return null
  const assembled = out.join('')
  return assembled.includes('V-') ? null : assembled
}

/** Every lesson the verb can carry, with its assembled form. */
export function verbWebFor(verb, lessons) {
  return lessons
    .map((lesson) => ({ lesson, assembled: assemblePattern(lesson, verb) }))
    .filter((x) => x.assembled)
}
