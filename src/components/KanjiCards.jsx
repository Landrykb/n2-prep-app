import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { useLanguage } from '../hooks/useLanguage.js'
import {
  CARD_TOTAL,
  fetchKanjiCards,
  loadKanjiCardData,
  loadSoundKeys,
  markCardForgot,
  markCardShown,
} from '../lib/kanjiCards.js'
import { gradeReading, kataToHira, readingOptions } from '../lib/cardQuiz.js'
import TtsButton from './TtsButton.jsx'

// Kanji flash cards (Doc 16, 2026-11-15) — the app door of
// the Telegram deck. Same rows, same echo schedule: the
// question face first (say the reading and meaning), then
// the full card, then Got it / Forgot it — exactly the bot's
// flow, so reviewing here moves the Telegram echoes too.

const INK = '#F5F2EA'
const DONE = '#787C96'
const CORAL = '#FF6B57'

function Glyph({ paths, char, size = 220, upto = null, hot = false, hotStrokes = null }) {
  const shown = upto == null ? paths : paths.slice(0, upto)
  if (!paths.length) {
    return (
      <span
        className="font-bold text-[#F5F2EA] leading-none"
        style={{ fontSize: size * 0.72 }}
      >
        {char}
      </span>
    )
  }
  const hotSet = hotStrokes?.length ? new Set(hotStrokes) : null
  return (
    <svg viewBox="0 0 109 109" width={size} height={size} aria-hidden="true">
      {shown.map((d, i) => (
        <path
          key={i}
          d={d}
          fill="none"
          stroke={
            hotSet
              ? hotSet.has(i) ? CORAL : INK
              : hot && i === shown.length - 1 ? CORAL : upto == null ? INK : DONE
          }
          strokeWidth={upto == null ? 3.4 : 5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </svg>
  )
}

function StrokeStrip({ paths }) {
  if (!paths.length) return null
  return (
    <div className="flex flex-wrap gap-1.5">
      {paths.map((_, k) => (
        <div key={k} className="relative rounded-md bg-[#20203A] p-1">
          <Glyph paths={paths} char="" size={40} upto={k + 1} hot />
          <span className="absolute bottom-0 right-1 text-[9px] font-semibold text-slate-500">
            {k + 1}
          </span>
        </div>
      ))}
    </div>
  )
}

function WordRow({ entry, char, t }) {
  return (
    <div>
      <p className="text-2xl font-bold leading-tight">
        {[...entry.word].map((c, i) => (
          <span key={i} className={c === char ? 'text-[#FF6B57]' : 'text-white'}>
            {c}
          </span>
        ))}
        <span className="ml-3 align-middle text-base font-medium text-[#FFA08D]">
          {entry.reading}
        </span>
      </p>
      {entry.meaning && <p className="text-sm text-slate-400">{entry.meaning}</p>}
    </div>
  )
}

function DeckCard({ row, index, total, familyLabel, onNext, t }) {
  const [face, setFace] = useState('question')
  const [data, setData] = useState(null)
  const [shownRow, setShownRow] = useState(row)
  const [verdict, setVerdict] = useState(null)
  const shownOnce = useRef(false)

  // A presentation counts as the showing — the same moment
  // Telegram counts at send. Once per card.
  useEffect(() => {
    if (shownOnce.current) return
    shownOnce.current = true
    markCardShown(row).then((advanced) => {
      if (advanced) setShownRow(advanced)
    })
    loadKanjiCardData(row.kanji).then(setData)
  }, [row])

  // Read it, do not grade yourself (issue #43): the typed
  // hiragana is graded; a miss repeats the step in a few
  // hours, exactly like the bot. Show answer is the escape
  // and counts as a miss.
  const resolve = async (text) => {
    const graded = text !== null && data
      ? gradeReading(text, data.on, data.kun)
      : { correct: false }
    setVerdict(graded.correct)
    setFace('answer')
    if (!graded.correct) await markCardForgot(shownRow)
  }
  const primaryReading = data
    ? kataToHira(String(data.on || '').split('・')[0].trim())
      || String(data.kun || '').split('・')[0].replace(/[()]/g, '').trim()
    : ''

  return (
    <div className="space-y-5">
      <p className="text-center text-xs font-semibold tracking-wide text-slate-400">
        {t('cards.progress', { current: index + 1, total })}
        {' · '}
        {row.kanji} · {shownRow.sends}/{CARD_TOTAL}
        {familyLabel ? ` · ${familyLabel}` : ''}
      </p>
      {face === 'question' ? (
        <div className="space-y-5 pt-2">
          <div className="flex justify-center">
            <Glyph
              paths={data?.paths ?? []}
              char={row.kanji}
              size={250}
              hotStrokes={data?.hotStrokes}
            />
          </div>
          <p className="text-center text-lg font-bold tracking-wide text-[#FFA08D]">
            {t('cards.readPrompt')}
          </p>
          {data?.soundKey && !data.soundKey.selfBreaks && (
            <p className="text-center text-sm text-slate-400">
              {t('cards.soundHint', {
                part: data.soundKey.part,
                reading: data.soundKey.reading,
              })}
            </p>
          )}
          {/* Mini quiz (issue #46): buttons with ways to
              read it, choose one, right or wrong. The
              family's breaker readings lead the traps. */}
          {data && (() => {
            const quiz = readingOptions(
              row.kanji, data.on, data.kun,
              (data.soundKey?.breakers ?? []).map((b) => b.r),
              shownRow.sends,
            )
            if (!quiz) return null
            return (
              <div className="grid grid-cols-2 gap-3">
                {quiz.options.map((opt) => (
                  <button
                    key={opt}
                    onClick={() => resolve(opt)}
                    className="rounded-xl border border-white/15 bg-white/5 py-4 text-2xl font-bold text-white"
                  >
                    {opt}
                  </button>
                ))}
              </div>
            )
          })()}
          <button
            onClick={() => resolve(null)}
            className="w-full py-1 text-sm font-medium text-slate-400"
          >
            {t('cards.showAnswer')}
          </button>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="flex justify-center">
            <Glyph paths={data?.paths ?? []} char={row.kanji} size={170} />
          </div>
          {verdict !== null && (
            <p className={`text-center text-base font-bold ${verdict ? 'text-emerald-300' : 'text-[#FFA08D]'}`}>
              {verdict
                ? t('cards.correct', { reading: primaryReading })
                : t('cards.readsBack', { reading: primaryReading })}
            </p>
          )}
          {(data?.on || data?.kun) && (
            <p className="flex items-center justify-center gap-2 text-center text-xl text-white">
              {data?.on && (
                <>
                  <span className="mr-2 text-xs font-bold text-[#FFA08D]">{t('cards.on')}</span>
                  {data.on}
                </>
              )}
              {data?.kun && (
                <>
                  <span className="ml-4 mr-2 text-xs font-bold text-[#FFA08D]">{t('cards.kun')}</span>
                  {data.kun}
                </>
              )}
              {primaryReading && <TtsButton text={primaryReading} />}
            </p>
          )}
          {data?.meaning && (
            <p className="text-center text-2xl font-bold text-white">{data.meaning}</p>
          )}
          {(data?.parts?.length > 0 || data?.hook) && (
            <div className="space-y-2">
              <p className="text-[11px] font-bold tracking-widest text-slate-500">
                {t('cards.makeUp')}
              </p>
              {data?.parts?.length > 0 && (
                <p className="flex flex-wrap items-start gap-x-3 gap-y-1">
                  {data.parts.map((p, i) => (
                    <span key={i} className="flex items-start gap-1.5">
                      {i > 0 && <span className="pt-1 text-slate-500">+</span>}
                      <span className="flex flex-col">
                        <span className="flex items-baseline gap-1.5">
                          <span
                            className={`text-xl font-bold ${p.sound ? 'text-[#FF6B57]' : 'text-white'}`}
                          >
                            {p.glyph}
                          </span>
                          {p.reading && <span className="text-xs text-[#FFA08D]">{p.reading}</span>}
                          {p.name && <span className="text-xs text-slate-400">{p.name}</span>}
                        </span>
                        {data.parts.some((q) => q.sound) && (
                          <span
                            className={`text-[10px] tracking-wide ${p.sound ? 'text-[#FFA08D]' : 'text-slate-500'}`}
                          >
                            {t(p.sound ? 'cards.roleSound' : 'cards.roleMeaning')}
                          </span>
                        )}
                      </span>
                    </span>
                  ))}
                </p>
              )}
              {data?.hook && (
                <p className="text-sm leading-relaxed text-[#FFA08D]">{data.hook}</p>
              )}
              {data?.soundKey && (
                <div className="space-y-1 pt-1">
                  <p className="text-[11px] font-bold tracking-widest text-slate-500">
                    {t('cards.soundFamily')}
                    {' · '}
                    <span className="text-[#FFA08D]">
                      {data.soundKey.part} {data.soundKey.reading}
                    </span>
                  </p>
                  <p className="flex flex-wrap items-baseline gap-x-3">
                    <span className="text-xl tracking-[0.2em] text-white">
                      {data.soundKey.members}
                    </span>
                    {data.soundKey.breakers?.map((b) => (
                      <span key={b.g} className="text-sm text-slate-500">
                        {b.g} {b.r}
                      </span>
                    ))}
                  </p>
                  {(data.soundKey.selfBreaks || data.soundKey.breakers?.length > 0) && (
                    <p className="text-xs italic text-slate-500">{t('cards.hintNotRule')}</p>
                  )}
                </div>
              )}
            </div>
          )}
          {data?.paths?.length > 0 && (
            <div className="space-y-2">
              <p className="text-[11px] font-bold tracking-widest text-slate-500">
                {t('cards.strokeOrder')}
              </p>
              <StrokeStrip paths={data.paths} />
            </div>
          )}
          {data?.words?.length > 0 && (
            <div className="space-y-3">
              <p className="text-[11px] font-bold tracking-widest text-slate-500">
                {t('cards.commonWords')}
              </p>
              {data.words.map((w) => (
                <WordRow key={w.word} entry={w} char={row.kanji} t={t} />
              ))}
            </div>
          )}
          <button
            onClick={onNext}
            className="w-full rounded-xl bg-[#FF6B57] py-3 text-base font-bold text-white"
          >
            {t('cards.next')}
          </button>
        </div>
      )}
    </div>
  )
}

export default function KanjiCards() {
  const { t } = useLanguage()
  const [summary, setSummary] = useState(null)
  const [open, setOpen] = useState(false)
  const [deck, setDeck] = useState([])
  const [index, setIndex] = useState(0)
  const [reviewed, setReviewed] = useState(0)
  const [familyLabels, setFamilyLabels] = useState({})

  const refresh = useCallback(async () => {
    setSummary(await fetchKanjiCards())
  }, [])

  useEffect(() => {
    refresh()
    const onFocus = () => refresh()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [refresh])

  // Scroll lock while the deck is open: the page behind must
  // not scroll under the overlay.
  useEffect(() => {
    if (!open) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [open])

  if (!summary) return null
  const dueCount = summary.due.length
  const total = summary.rows.length
  const nextRow = summary.rows.find((r) => r.sends < CARD_TOTAL)
  const nextWhen = nextRow
    ? new Intl.DateTimeFormat(undefined, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }).format(new Date(nextRow.next_due_at))
    : null

  const startReview = async () => {
    // Family order (issue #43): due cards sharing a sound
    // part sit together, so the similar sounds are read in
    // one run. The app cannot register new keepers (inserts
    // are the bot's), so the batch is the due deck itself,
    // ordered; Telegram grows the family.
    const keys = await loadSoundKeys().catch(() => ({}))
    const due = [...summary.due]
    const ordered = []
    const labels = {}
    const used = new Set()
    for (const row of due) {
      if (used.has(row.kanji)) continue
      ordered.push(row)
      used.add(row.kanji)
      const key = keys?.[row.kanji]
      if (!key) continue
      const mates = due.filter(
        (r) => !used.has(r.kanji) && key.members.includes(r.kanji),
      )
      if (mates.length) {
        const label = `${t('cards.soundFamily')} · ${key.part} ${key.reading}`
        labels[row.kanji] = label
        for (const mate of mates) {
          ordered.push(mate)
          used.add(mate.kanji)
          labels[mate.kanji] = label
        }
      }
    }
    setFamilyLabels(labels)
    setDeck(ordered)
    setIndex(0)
    setReviewed(0)
    setOpen(true)
  }

  const next = () => {
    setReviewed((n) => n + 1)
    if (index + 1 < deck.length) {
      setIndex(index + 1)
    } else {
      setOpen(false)
      refresh()
    }
  }

  return (
    <section className="rounded-3xl bg-[#151129] border border-white/5 p-4 sm:p-6 space-y-4">
      <div>
        <p className="text-[11px] font-bold tracking-widest text-slate-500">
          {t('cards.eyebrow')}
        </p>
        <h3 className="text-lg font-bold text-white leading-snug mt-0.5">
          {t('cards.title')}
        </h3>
      </div>
      {total === 0 ? (
        <p className="text-sm text-slate-400">{t('cards.empty')}</p>
      ) : (
        <div className="space-y-3">
          <p className="text-4xl font-extrabold tabular-nums text-white">
            {dueCount}
            <span className="ml-2 align-middle text-sm font-semibold text-slate-400">
              {t('cards.due')}
            </span>
          </p>
          <p className="text-sm text-slate-400">
            {t('cards.inRotation', { count: total })}
            {dueCount === 0 && nextWhen
              ? ` · ${t('cards.nextEcho', { when: nextWhen })}`
              : ''}
          </p>
          {dueCount > 0 && (
            <button
              onClick={startReview}
              className="w-full rounded-xl bg-[#FF6B57] py-2.5 text-sm font-bold text-white"
            >
              {t('cards.review')}
            </button>
          )}
        </div>
      )}

      {open && deck.length > 0 && createPortal(
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 200,
            backgroundColor: '#0D0B1A',
            overflowY: 'auto',
            WebkitOverflowScrolling: 'touch',
          }}
        >
          <div className="mx-auto max-w-md px-4 py-5">
            <div className="mb-4 flex items-center justify-between">
              <p className="text-sm font-bold text-white">{t('cards.title')}</p>
              <button
                onClick={() => {
                  setOpen(false)
                  refresh()
                }}
                aria-label={t('cards.close')}
                className="rounded-lg bg-white/5 p-2 text-slate-300"
              >
                <X size={18} />
              </button>
            </div>
            <DeckCard
              key={`${deck[index].kanji}-${index}`}
              row={deck[index]}
              index={index}
              total={deck.length}
              familyLabel={familyLabels[deck[index].kanji] || ''}
              onNext={next}
              t={t}
            />
            {reviewed > 0 && index === 0 && (
              <p className="mt-4 text-center text-xs text-slate-500">
                {t('cards.doneLine', { count: reviewed })}
              </p>
            )}
          </div>
        </div>,
        document.body,
      )}
    </section>
  )
}
