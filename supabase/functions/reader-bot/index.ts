import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { applyFeedback, BANDS, bandRank, buildKnownSet, capCandidates, countKnownContent, currentBatchWords, deckCreditSet, evaluateDraft, fitCallback, FOUNDATIONS_COMFY_TARGET, hasFeedbackFor, isColdStart, isDispatchDue, kanjiReadings, levelKeyboard, nextForbiddenList, parseFitCallback, passageNewKanji, passageRatio, passageRecyclesBatch, pickGentle, pickPassage, pickStarter, resolveBand, seenKanjiSet, serveBandFor, shouldAskLevel, shouldGenerate, spokenText, unknownContentHeadwords, voiceReadWindow } from './fit.ts'
import { DECK_LEVELS } from './deck.ts'
import { DECK_GLOSS } from './gloss.ts'
import { JMDICT_COMPOUNDS, JMDICT_READINGS_ALT } from './jmdict-gloss.ts'
import { segmentText } from './segment.ts'
import { synthesizeSpeechOgg } from './voice.ts'
import { READ_ALOUD_PASS_SCORE, candidatesInText, firstMissedCandidate, missedSentences, passageHalves, scoreReadAloud, splitPassageSentences } from './score.ts'
import { HEARD_FLOOR, heardReading, loadHeardDict, matchHeardWords, selectHeardTargets, summariseHeard } from './ambient.ts'
import { bt, botFittedFooter, botLevelIntro, botTrialUpCopy, languageFromState, languageFromStateRow, voiceResultKeyboard, type BotLang } from './i18n.ts'
import { BASIC_KANJI } from './kanji-basic.ts'
import { gradeReading, kataToHira, readingOptions } from './cardQuiz.ts'

// Yonde Reader bot (Doc 16 §6/§7 R0, Doc 12 step 3.6).
//
// Two routes:
//   POST /functions/v1/reader-bot            — the Telegram webhook.
//   POST /functions/v1/reader-bot?dispatch=1 — the morning dispatch
//     (pg_cron; x-cron-secret vs READER_CRON_SECRET, fail closed).
// Operator setup (webhook + command registration) lives in the
// separate reader-admin function, so the bot token never leaves
// Supabase env and this function carries no dead admin door.
//
// R0 scope (Doc 16 §7): linking via one-time codes the app mints,
// /read on demand with passages spine-fitted per learner (fit.ts — the
// ratio gate is code, never AI), and one-tap mining of the passage's
// new words into the ONE queue inside the learner_state document.
// R0.5 adds fitted generation as the bank-miss fallback (see
// tryGenerate below): AI drafts, code validates, the gate is the same.
// Cold start (Doc 16 §5 amendment #2): a learner with no diagnosis
// and <40 known content words has no fitting basis at all — /read
// serves a LABELLED starter from the low bands (fit.ts pickStarter)
// instead of the dead-end reply, and fitted generation is skipped
// until a basis exists.
// Declared level (Doc 16 §5 amendment #3): the starter track still
// made the checkup the only road to fitting, and Landry's answer was
// that he never entered a level anywhere — /read must not demand
// homework. So with NO band basis at all, /read first asks ONE
// question with one-tap buttons; the tap is stored on the link row
// (declared_band, migration 00011) and becomes the fitting basis —
// a starting belief the learner states, overridden by a real
// diagnosis whenever one exists, and labelled as declared in every
// footer. /level re-opens the question at any time.
// Adaptive fit (Doc 16 §5 amendment #4): even a stated level is a
// snapshot, so the fit ADAPTS ITSELF around the basis band. Every
// passage send carries a feedback row — [Read It ✓] [Push Me 🔥]
// [Too Hard] — whose taps move a step state on the link row
// (fit_step / last_good_step / comfy_streak, migration 00012) via
// applyFeedback in fit.ts: comfortable reads ratchet the previous
// known level and trial a stretch, Push Me steps up for fun, and
// Too Hard runs the overshoot protocol (apologize, explain what
// was sent, step back to the previous known level — never a crash
// below it). /read aims at serveBandFor(basis, fit_step).
//
// 2026-11-06 late (Landry, live: "build everything, don't stop") —
// R1/R2 pulled forward, Doc 16 build status:
// · CONTINUATION: a Too Hard or Push Me tap no longer ends in a
//   promise — after the protocol message the NEXT passage is served
//   immediately, at the stepped-back / pushed step. Silence after
//   feedback was the live test's first gap.
// · OVERSHOOT v2: when the too-hard passage carried no unknown
//   candidates (its difficulty was register — keigo — invisible to
//   the word gate), the explanation falls back to the words the
//   learner has not personally met (passage tokens not in their
//   QUEUE — credit is an assumption, the queue is fact), hardest
//   first; the honest "ran ahead of your words" line remains the
//   last resort. Register difficulty is a KNOWN GATE LIMIT (§9);
//   the Too Hard tap is today's corrective for it.
// · VOICE OUT: every passage send is followed by the passage as a
//   Telegram voice note (the file_id is cached on the passage row,
//   migration 00014). Text first, voice second; voice never blocks
//   text. The synthesis SEAT moved with amendment #6 (below): Edge
//   TTS refuses this function's datacenter egress, so an uncached
//   passage falls through a direct Edge attempt to a voice_jobs
//   row (migration 00016) for the VM Voice Worker to synthesize.
// · VOICE IN (R2): a voice note from a linked learner is the
//   read-aloud PROOF. With READER_STT_API_KEY set (amendment #6),
//   the note is transcribed by Groq's Whisper and SCORED in code
//   (score.ts — the readAloud twin): at/above 0.7 it counts as
//   that passage's comfy 'read' through the same applyFeedback +
//   dedupe the tap uses, and the reply carries the honest
//   reading-match line plus Nao's one fix. Without the key — or
//   on any transcription failure — the v1 duration proof
//   (voiceReadWindow plausibility) is the fallback, byte-for-byte
//   the v1 behaviour: no transcript, no score claim.
// · VOICE WORKER (amendment #6, 2026-11-07): the ?voicejob=<id>
//   route (x-cron-secret, the dispatch pattern) delivers
//   worker-made audio — download from the voice-cache bucket,
//   sendVoice, cache the file_id on the passage, mark the job
//   sent. The dispatch route sweeps done-but-unsent jobs as the
//   backstop, so a missed poke delays a voice note, never loses it.
// · MORNING DISPATCH (R1): POST ?dispatch=1, authorised by the
//   x-cron-secret header vs READER_CRON_SECRET (pg_cron fires it,
//   like yonde-call-scheduler), serves due learners their morning
//   passage — the bot's ONE sanctioned proactive message (§9).
// · MINI APP: every passage keyboard gains an "Open in Yonde" row
//   (web_app → the PWA /reader route) — tap-a-word lives there,
//   where per-word taps are possible; chat stays fully readable.
// · KANJI READINGS (amendment #9): every passage message carries a
//   collapsed breakdown of EVERY kanji-bearing word in the passage
//   (kanjiReadings in fit.ts, readings from DECK_GLOSS) — not just
//   the new words: a word known by deck credit can still hide a
//   kanji the learner never learned. Expandable blockquote after
//   the passage text; the passage itself stays clean, and the
//   stored text (voice-out, scoring) is untouched.
//
// The bot never nags (Doc 16 §9): it sends when asked, greets once
// each morning when due, and is silent otherwise. There is no
// reading streak and no missed-day message.
//
// Env: READER_BOT_TOKEN, READER_WEBHOOK_SECRET (both set as function
// secrets when the bot is created — never in code), PUSH_ADMIN_SECRET
// (the existing admin pattern from call-scheduler/push-send),
// SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY (runtime-injected).
// R0.5 adds: OPENROUTER_API_KEY (the chat function's project secret,
// reused under the same name) and optional READER_MODEL (default
// 'openrouter/free' — Doc 03 Tier C standing rule). Dispatch adds
// READER_CRON_SECRET (the pg_cron job's shared secret, which also
// authorises the ?voicejob route). Amendment #6 adds optional
// READER_STT_API_KEY (Groq — the voice-in transcription key;
// absent = the duration proof only, exactly the v1 behaviour).

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-admin-secret, x-telegram-bot-api-secret-token, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

// Ring the voice worker's doorbell (2026-11-13, the
// invocation diet): the worker no longer polls — it sleeps
// until a job's INSERT on worker_wake reaches it over a
// Realtime websocket, or its slow backstop timer fires
// (Landry's rule: idle means at rest). The insert rides THIS
// invocation, so the ring costs no extra function call.
// Best-effort: a failed ring costs latency, never the job.
export const pokeWorker = async (
  admin: { from: (table: string) => any },
): Promise<void> => {
  try {
    await admin.from('worker_wake').insert({})
  } catch { /* the backstop covers a failed ring */ }
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })

const RECENT_DAYS = 14

// The Mini App surface (Doc 16 R1): the live PWA's /reader route.
// web_app buttons are valid in private chats with the bot — and
// every Reader chat is private by design.
const MINI_APP_READER_URL = 'https://yonde.bleepx.dev/reader?tg=5'

// The doors to the app itself (Doc 16 §5 amendment #7): the app
// root, not just /reader. Every status and dead-end reply carries
// the Open Yonde button, the chat Menu button opens the same door
// (registered by reader-admin via setChatMenuButton), and /app is
// the typed route to it.
const MINI_APP_URL = 'https://yonde.bleepx.dev/?tg=5'
const MINI_APP_SESSION_URL = 'https://yonde.bleepx.dev/session?tg=5'
// Exact doors (integration audit): a button lands on the surface
// its copy names, never just the app root. 'app' is the whole-app
// door; 'reader' and 'session' land on those views directly (the
// client routes the literal /reader and /session paths).
const APP_DOORS = {
  app: { key: 'app.openYonde', url: MINI_APP_URL },
  reader: { key: 'app.openReader', url: MINI_APP_READER_URL },
  session: { key: 'app.openSession', url: MINI_APP_SESSION_URL },
} as const
type AppDoor = keyof typeof APP_DOORS
const appButton = (lang: BotLang, dest: AppDoor = 'app') => ({
  text: bt(lang, APP_DOORS[dest].key),
  web_app: { url: APP_DOORS[dest].url },
})
const appKeyboard = (lang: BotLang = 'en', rows: Record<string, unknown>[][] = [], dest: AppDoor = 'app') => ({
  inline_keyboard: [...rows, [appButton(lang, dest)]],
})
// The one continuation (integration audit): every terminal reply
// — a confirmation, a notice, a dead end — ends with the same two
// fixed slots, in the same order: the guided next step first
// ([Send Me a Passage], the door:read serve), the whole-app door
// last. A learner never has to guess what happens next.
const continuationKeyboard = (lang: BotLang = 'en') =>
  appKeyboard(lang, [
    [{ text: bt(lang, 'start.sendPassage'), callback_data: 'door:read' }],
  ])

// The morning greeting (Doc 16 R1/§9) is copy key
// 'morning.greeting' in i18n.ts: the one line that precedes a
// dispatched passage. Warm, short, and free of streak/nag
// language — it greets the day; it never comments on yesterday.

// --- R0.5 fitted generation (Doc 16 §7: pulled forward from R1) ---
// The bank was never written to the 95% rule, so bank-first alone
// leaves most /read calls with nothing that passes the gate. When —
// and only when — no bank passage fits, Tsuku drafts one and CODE
// validates it: segment, ratio, unknown cap, retry with the unknown
// words forbidden. The gate numbers do not move; generation is just
// a second, tireless author held to them. An accepted draft is
// cached into reading_passages (source 'foundry') so the bank grows
// toward the learners it actually serves.

// Six attempts over a four-model chain (2026-11-10): at four,
// every model got exactly one shot, and the first user's whole
// evening of serves died on single 429s and single overlong
// drafts — five generation_failed events, zero passages. Six
// lets the strong models shoot twice, after the 429 backoff
// breath, before the sequence gives up.
const GEN_MAX_ATTEMPTS = 6
const GEN_COOLDOWN_MS = 10 * 60 * 1000
const GEN_LENGTH_BY_BAND: Record<string, number> = { N5: 120, N4: 180, N3: 230, N2: 300, N1: 350 }

// Topic sources, in order: the learner's Twin persona (learner_state
// .profile.persona — the only structured life-context the profile
// carries today), else a rotation over everyday-life topics.
const PERSONA_TOPICS: Record<string, string> = {
  'resident': 'everyday life in a Japanese neighbourhood',
  'job-hunter': 'looking for a job in Japan — applications and interviews',
  'student': 'student life in Japan — school and a part-time job',
  'ssw': 'working life in Japan — the workplace and daily routines',
  'business': 'office life in Japan — meetings and email',
  'parent': 'family life in Japan — school notes and the city office',
}
const ROTATION_TOPICS = [
  'a visit to the city office',
  'trains and the station',
  'a convenience store stop',
  'work and colleagues',
  'a clinic visit and health',
  'the weather and the seasons',
  'shopping at a local shop',
  'neighbours and the neighbourhood',
]

function topicFor(state: Record<string, unknown>, userId: string): string {
  const profile = (state.profile ?? {}) as Record<string, unknown>
  const persona = typeof profile.persona === 'string' ? profile.persona : ''
  if (PERSONA_TOPICS[persona]) return PERSONA_TOPICS[persona]
  const day = Math.floor(Date.now() / 86400000)
  let h = 0
  for (let i = 0; i < userId.length; i++) h = (Math.imul(31, h) + userId.charCodeAt(i)) | 0
  return ROTATION_TOPICS[Math.abs(day + h) % ROTATION_TOPICS.length]
}

// Trim an overlong draft at a sentence boundary instead of
// discarding it (Doc 16 §5 amendment #7): the free model often runs
// past the length guard, and the 93–97% gate judges whatever
// survives the trim — nothing unjudged is ever sent. Returns null
// when there is no sentence boundary late enough to keep a real
// passage (≥400 chars): a stub is not a passage.
function trimDraftToFit(text: string, max = 1200): string | null {
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  const boundary = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('！'), cut.lastIndexOf('？'))
  if (boundary >= 400) return cut.slice(0, boundary + 1)
  // Salvage (2026-11-10): a long draft whose sentences run
  // past the cap still holds a good passage — end it at the
  // last clause comma and close the sentence. Only a true
  // run-on (no boundary of either kind past 400 chars) is
  // refused as too_long; the fit gate still judges the result.
  const comma = Math.max(cut.lastIndexOf('、'), cut.lastIndexOf('，'))
  if (comma >= 400) return cut.slice(0, comma) + '。'
  return null
}

// One OpenRouter draft (the chat function's call shape: same base,
// same headers, OPENROUTER_API_KEY env). Returns { text, reason }:
// text is the cleaned passage or null, and reason NAMES the
// outcome — 'ok', 'no_key', 'http_<status>', 'timeout', 'network',
// 'bad_response', 'too_short', 'too_long'. Until amendment #7 every
// failure collapsed into the same silent null, and production
// logged generation_failed { attempts: 0 } forever with no way to
// tell which door was closed. Generation failure must degrade to
// the honest reply, never break the webhook.

// Model chain (2026-11-08): relying on 'openrouter/free'
// alone silently broke production generation — the router's
// free pool changed (Nov 2026 catalogue: mostly tiny, code and
// reasoning models) and every response came back in a shape
// the old parser rejected: generation_failed { reason:
// 'bad_response', attempts: 0 } on every attempt, both
// surfaces, for two days, while /read kept answering with the
// one benched passage. Each attempt now walks NAMED free
// models (verified present in the catalogue the day this
// shipped; Gemma first — multilingual, instruction-tuned),
// and the parser accepts the shapes those models actually
// return. READER_MODEL, when set, is tried first.
const GEN_MODEL_CHAIN = [
  'google/gemma-4-31b-it:free',
  'google/gemma-4-26b-a4b-it:free',
  // A different provider pool for when Google's free endpoints
  // rate-limit (2026-11-09: a 429 storm on both Gemmas no-fitted
  // the first user's Mini App open; chain verified against
  // OpenRouter's live free catalogue the same day).
  'nvidia/nemotron-3-ultra-550b-a55b:free',
  'openrouter/free',
]

function genModels(): string[] {
  const pinned = Deno.env.get('READER_MODEL') ?? ''
  const chain = pinned ? [pinned, ...GEN_MODEL_CHAIN] : [...GEN_MODEL_CHAIN]
  return [...new Set(chain)]
}

// Model availability (owner, 2026-12-30: "always use
// actually available models"): the preferred chain is
// filtered against OpenRouter's live catalogue, cached
// ten minutes per instance, so a removed model is never
// called. If the catalogue itself is unreachable, the
// preferred chain is used as-is: the check can never
// become the failure it prevents.
let modelCatalogueCache: { at: number; ids: Set<string> } | null = null
async function liveModels(preferred: string[]): Promise<string[]> {
  try {
    if (!modelCatalogueCache || Date.now() - modelCatalogueCache.at > 600_000) {
      const res = await fetch('https://openrouter.ai/api/v1/models')
      if (res.ok) {
        const data = await res.json().catch(() => null) as { data?: Array<{ id?: string }> } | null
        const ids = new Set<string>((data?.data ?? []).map((m) => String(m?.id ?? '')).filter(Boolean))
        if (ids.size) modelCatalogueCache = { at: Date.now(), ids }
      }
    }
  } catch { /* catalogue unreachable: the preferred chain stands */ }
  if (!modelCatalogueCache) return preferred
  const live = preferred.filter((m) => modelCatalogueCache!.ids.has(m))
  return live.length ? live : preferred
}

async function genModelsLive(): Promise<string[]> {
  return liveModels(genModels())
}

// Pull the passage text out of a chat-completions response,
// tolerantly: plain string content (the classic shape),
// content as an array of parts (several free providers),
// the legacy completions `text` field, an error object riding
// a 200, or a reasoning model that spent its whole answer
// thinking (reasoning_only — chain-of-thought is not a
// passage and is never served as one).
function extractContent(data: unknown): { text: string | null; reason: string } {
  if (!data || typeof data !== 'object') return { text: null, reason: 'bad_response' }
  const d = data as Record<string, unknown>
  if (d.error) return { text: null, reason: 'api_error' }
  const choices = d.choices as Array<Record<string, unknown>> | undefined
  const choice = choices?.[0]
  if (!choice) return { text: null, reason: 'bad_response' }
  const message = choice.message as Record<string, unknown> | undefined
  const content = message?.content
  if (typeof content === 'string' && content.trim()) return { text: content, reason: 'ok' }
  if (Array.isArray(content)) {
    const joined = content
      .map((part) => {
        const p = part as Record<string, unknown> | null
        return typeof p?.text === 'string' ? p.text : ''
      })
      .join('')
    if (joined.trim()) return { text: joined, reason: 'ok' }
  }
  if (typeof choice.text === 'string' && choice.text.trim()) return { text: choice.text, reason: 'ok' }
  if (typeof message?.reasoning === 'string' && (message.reasoning as string).trim()) {
    return { text: null, reason: 'reasoning_only' }
  }
  return { text: null, reason: 'bad_response' }
}

async function generateDraft(band: string, topic: string, chars: number, forbidden: string[], model: string, targets: string[] = []): Promise<{ text: string | null; reason: string }> {
  const key = Deno.env.get('OPENROUTER_API_KEY') ?? ''
  if (!key) return { text: null, reason: 'no_key' }
  const system =
    'You write short, natural Japanese reading passages for a language-learning app. ' +
    'Write plain, warm, everyday Japanese at exactly the requested JLPT level, using mostly simple everyday words. ' +
    'Write ONE passage only: no title, no furigana, no romaji, no English, no commentary before or after.'
  const forbiddenLine = forbidden.length > 0
    ? `\nDo not use any of these words at all: ${forbidden.join('、')}.`
    : ''
  // Heard Words seeding (Doc 22): the learner's own heard words
  // are the preferred new-word dose — the passage is written
  // around the Japanese their life already said to them.
  const targetLine = targets.length > 0
    ? `\nThe learner recently heard these words in real life. Work as many of them as fit naturally into the passage: ${targets.join('、')}. They count toward the at-most-8 unknown words.`
    : ''
  const user =
    `Write a passage of about ${chars} Japanese characters at JLPT ${band} level about: ${topic}. ` +
    `Never write more than ${chars + 80} characters in total. End every sentence with 。 ` +
    `You may use at most about 8 words that a ${band} learner would not know yet.${forbiddenLine}${targetLine}`
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 20000)
  try {
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        'Authorization': `Bearer ${key}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': Deno.env.get('APP_URL') ?? 'https://yonde.app',
        'X-Title': 'Yonde',
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        temperature: 0.7,
        // Token budget scaled to the ask (2026-11-10): a flat
        // 800 invited essays for a 300-character passage, and
        // the essays came back 'too_long'. ~1.9 tokens per
        // character is generous headroom without essay room.
        max_tokens: Math.min(800, Math.max(320, Math.round(chars * 1.9))),
      }),
    })
    if (!res.ok) {
      console.error(`reader-bot: generation HTTP ${res.status}`)
      return { text: null, reason: `http_${res.status}` }
    }
    const data = await res.json().catch(() => null)
    const extracted = extractContent(data)
    if (extracted.text === null) return { text: null, reason: extracted.reason }
    const raw = extracted.text
    const cleaned = raw.replace(/```[a-z]*\n?/gi, '').replace(/```/g, '').trim()
    if (cleaned.length < 30) return { text: null, reason: 'too_short' }
    const text = trimDraftToFit(cleaned)
    if (text === null) return { text: null, reason: 'too_long' }
    return { text, reason: 'ok' }
  } catch (err) {
    const reason = (err as Error)?.name === 'AbortError' ? 'timeout' : 'network'
    console.error(`reader-bot: generation draft failed reason=${reason}`)
    return { text: null, reason }
  } finally {
    clearTimeout(timer)
  }
}

// --- small ports of client logic (twins pinned on the client side) ---

// queueItemId from src/lib/queue.js — same hash, so a word mined here
// dedupes against the same word added in the app, and vice versa.
function queueItemId(source: string, front: string): string {
  let h = 0
  const s = `${source}|${front}`
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0
  return `q${(h >>> 0).toString(36)}-${s.length}`
}

// createCardState from src/lib/fsrs.js — a brand-new FSRS card.
function freshCardState(now: Date) {
  return {
    stability: 0,
    difficulty: 0,
    due: now.toISOString(),
    lastReview: null,
    reps: 0,
    lapses: 0,
    state: 'new',
  }
}

// --- Telegram helpers ---

const esc = (s: string) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

async function tg(token: string, method: string, payload: unknown) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const body = await res.json().catch(() => null)
  if (!res.ok || !body?.ok) {
    console.error(`reader-bot: telegram ${method} failed status=${res.status}`)
  }
  return body
}

const sendMessage = (token: string, chatId: number, text: string, extra: Record<string, unknown> = {}) =>
  tg(token, 'sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', ...extra })

// --- copy (Hori's voice; plain language; no streak talk, ever) ---
// All user-facing furniture lives in i18n.ts (Doc 16 §5
// amendment #11), keyed by the linked user's app language. The
// comments that used to sit on each constant — the voice-proof
// instruction (amendment #10), the N7+ joke reply (amendment #7),
// the ratchet announcement, the level ask + intro (amendment #3),
// the starter footer (amendment #2) and the checkup switch line —
// describe copy keys there now: 'voice.instruction',
// 'n7.jokeReply', 'trialUp', 'level.ask' / 'level.intro*',
// 'starter.footer' and 'checkup.switch'.

// The first sentence of `text` containing `word` — the mined card's
// context line (Doc 16 §3: the card carries the sentence it came from).
function sentenceWith(text: string, word: string): string {
  const sentences = String(text).split(/(?<=[。！？\n])/)
  const hit = sentences.find((s) => s.includes(word))
  const chosen = (hit ?? text).trim()
  return chosen.length > 120 ? `${chosen.slice(0, 117)}...` : chosen
}

// Passage text with new words bolded (+ reading in parentheses).
// Rebuilt by scanning the raw text, so it is exact regardless of how
// the passage was tokenised.
function renderPassage(text: string, newWords: { word: string; reading: string }[]): string {
  const surfaces = [...newWords].sort((a, b) => b.word.length - a.word.length)
  let out = ''
  let i = 0
  while (i < text.length) {
    const hit = surfaces.find((w) => w.word && text.startsWith(w.word, i))
    if (hit) {
      const reading = hit.reading && hit.reading !== hit.word ? `（${esc(hit.reading)}）` : ''
      out += `<b>${esc(hit.word)}${reading}</b>`
      i += hit.word.length
    } else {
      out += esc(text[i])
      i++
    }
  }
  return out
}

// Stored bank candidates carry { word, reading, meaning, h } — no
// level of their own. capCandidates orders by deck level, so the
// send and mine paths resolve each candidate's level here: the deck
// first, then the passage's own tokens (a token's `l` is the level
// the bank builder assigned, scene overrides included), else null
// (capCandidates sorts null level last).
function withCandidateLevels(passage: Record<string, unknown>) {
  const cands = Array.isArray(passage.new_word_candidates)
    ? (passage.new_word_candidates as { word: string; reading: string; meaning: string; h?: string; level?: string | null }[])
    : []
  const tokenLevel = new Map<string, string | null>()
  const tokens = Array.isArray(passage.tokens) ? passage.tokens : []
  for (const t of tokens) {
    const tok = t as { h?: string; l?: string | null }
    if (tok && typeof tok.h === 'string' && !tokenLevel.has(tok.h)) tokenLevel.set(tok.h, tok.l ?? null)
  }
  const deck = DECK_LEVELS as Record<string, string>
  return cands.map((c) => {
    const head = c.h || c.word
    const level = deck[head] ?? tokenLevel.get(head) ?? c.level ?? null
    return { ...c, level }
  })
}

// The text a speech engine should SAY for a passage (amendment
// #35): spokenText over the passage's tokens, guided by the deck
// gloss, the JMdict supplement and the alternate-readings map —
// so この町 is spoken このまち, never このちょう. Synthesis only:
// scoring and the stored text keep the raw passage, exactly as
// before. Falls back to the raw text when no tokens are stored.
function spokenPassageText(passage: Record<string, unknown>): string {
  const raw = String(passage.text ?? '')
  const tokens = Array.isArray(passage.tokens) ? passage.tokens : []
  if (!tokens.length) return raw
  const glossBook = DECK_GLOSS as Record<string, { reading: string; meaning: string }>
  const compounds = JMDICT_COMPOUNDS as Record<string, [string, string]>
  const guided = spokenText(
    tokens as { s: string; h: string }[],
    (h: string) => glossBook[h]?.reading ?? compounds[h]?.[0],
    (w: string) => (JMDICT_READINGS_ALT as Record<string, string[]>)[w],
  )
  return guided || raw
}

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }
  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405)
  }

  const botToken = Deno.env.get('READER_BOT_TOKEN') ?? ''
  const webhookSecret = Deno.env.get('READER_WEBHOOK_SECRET') ?? ''
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''

  try {
    // ---------- no setup route here — on purpose ----------
    // Registration (webhook + command list) lives in the separate
    // reader-admin function (verify_jwt = true + the service_role
    // claims check). This function's earlier ?setup=1 route accepted
    // only the unrecoverable admin secret or the gateway-rejected
    // runtime key, so it could never be used — a dead door is attack
    // surface, and it was removed 2026-11-06 (Doc 16).

    // ---------- cron routes: morning dispatch (R1) + voice jobs ----------
    // Checked BEFORE the webhook route: cron callers carry no
    // Telegram secret, only x-cron-secret vs READER_CRON_SECRET.
    // Fail closed: no env secret set, no service — ever. Two flags:
    //   ?dispatch=1     — the morning run (pg_cron, R1);
    //   ?voicejob=<id>  — the Voice Worker's completion poke
    //     (voice-queue fires it the moment a job's audio lands;
    //     amendment #6).
    // The actual serving happens in handleDispatch / handleVoiceJob
    // once the shared helpers below exist; this branch only
    // authorises and flags.
    const routeParams = new URL(req.url).searchParams
    let dispatchMode = false
    let voiceJobId: string | null = null
    let cardJobId: string | null = null
    // ---------- web automatic-listening chunks (Doc 22) ----------
    // The app's automatic mode records short chunks in the page
    // and posts them here: ?webchunk=1 with the learner's own
    // Supabase JWT as Bearer. Auth is the JWT itself (validated
    // against Auth with the service client) — no Telegram secret,
    // no cron secret; the chunk is transcribed, matched against
    // the same dictionary, counted, and dropped, exactly like a
    // bot stretch (handleWebChunk, beside handleAmbientChunk).
    // Fail closed at every step: no token, no user, no audio,
    // no service.
    let webChunk: { userId: string; audio: ArrayBuffer; mime: string } | null = null
    let webProbe: { userId: string; payload: Record<string, unknown> } | null = null
    let webDm: { userId: string; text: string; seeded: string[] } | null = null
    const supabaseAdmin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } })
    // ---------- cooked-passage DM mirror (2026-11-10) ----------
    // The two sides work together (his words): the words pass
    // into the reading panel AND the cooked passage is sent to
    // the DM chat too. The app posts the passage it just
    // served (?dm=1, the learner's own JWT, JSON body) and the
    // bot delivers it to the linked chat in the passage
    // format. Fail closed: no token, no user, no text, no send.
    if (routeParams.get('dm') === '1') {
      const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim()
      if (!token) return json({ error: 'Unauthorized' }, 401)
      const { data: userData } = await supabaseAdmin.auth.getUser(token)
      const userId = userData?.user?.id
      if (!userId) return json({ error: 'Unauthorized' }, 401)
      const body = await req.json().catch(() => null) as Record<string, unknown> | null
      const text = typeof body?.text === 'string' ? body.text.slice(0, 2000) : ''
      if (!text) return json({ error: 'text required' }, 400)
      webDm = {
        userId,
        text,
        seeded: Array.isArray(body?.seeded)
          ? body.seeded.filter((w): w is string => typeof w === 'string').slice(0, 8)
          : [],
      }
    } else if (routeParams.get('webchunk') === '1') {
      const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim()
      if (!token) return json({ error: 'Unauthorized' }, 401)
      const { data: userData } = await supabaseAdmin.auth.getUser(token)
      const userId = userData?.user?.id
      if (!userId) return json({ error: 'Unauthorized' }, 401)
      // A JSON body is a PROBE, not audio (Doc 22 beacon): the
      // app's own capability/failure report — which engine it
      // chose, which microphone routes exist on this surface,
      // where a chunk died. Client-side metric mirrors proved
      // lossy in the Telegram webview (an evening of device
      // failures left zero rows server-side), so the facts ride
      // the same authenticated route as the audio and are logged
      // here, with the service client. Only known keys with
      // primitive values are kept — flags and counts, never
      // audio, never text.
      if ((req.headers.get('content-type') ?? '').includes('application/json')) {
        const body = await req.json().catch(() => null) as Record<string, unknown> | null
        const raw = (body?.probe && typeof body.probe === 'object') ? body.probe as Record<string, unknown> : {}
        const payload: Record<string, unknown> = { surface: 'web-beacon' }
        for (const k of ['event', 'engine', 'kind', 'gum']) {
          if (typeof raw[k] === 'string') payload[k] = String(raw[k]).slice(0, 60)
        }
        for (const k of ['sr', 'rec', 'tg']) {
          if (typeof raw[k] === 'boolean') payload[k] = raw[k]
        }
        if (typeof raw.http === 'number') payload.http = raw.http
        webProbe = { userId, payload }
      } else {
        const form = await req.formData().catch(() => null)
        const file = form?.get('audio')
        if (!(file instanceof File)) return json({ error: 'audio required' }, 400)
        if (file.size === 0 || file.size > 20 * 1024 * 1024) return json({ error: 'bad audio size' }, 400)
        webChunk = { userId, audio: await file.arrayBuffer(), mime: file.type || 'audio/webm' }
      }
    } else if (routeParams.get('dispatch') === '1' || routeParams.get('voicejob') || routeParams.get('cardjob')) {
      const cronSecret = Deno.env.get('READER_CRON_SECRET') ?? ''
      const providedCron = req.headers.get('x-cron-secret') ?? ''
      if (!cronSecret || !providedCron || providedCron !== cronSecret) {
        return json({ error: 'Unauthorized' }, 401)
      }
      if (!botToken) {
        console.error('reader-bot: READER_BOT_TOKEN is not set')
        return json({ error: 'Bot is not configured' }, 500)
      }
      if (routeParams.get('dispatch') === '1') dispatchMode = true
      else if (routeParams.get('cardjob')) cardJobId = routeParams.get('cardjob')
      else voiceJobId = routeParams.get('voicejob')
    } else {
      // ---------- webhook route ----------
      // Fail closed: no configured secret, no service.
      if (!webhookSecret || req.headers.get('x-telegram-bot-api-secret-token') !== webhookSecret) {
        return json({ error: 'Unauthorized' }, 401)
      }
      if (!botToken) {
        console.error('reader-bot: READER_BOT_TOKEN is not set')
        return json({ error: 'Bot is not configured' }, 500)
      }
    }

    const update = (dispatchMode || voiceJobId || webChunk || webProbe || webDm) ? null : await req.json().catch(() => null)
    if (!dispatchMode && !voiceJobId && !webChunk && !webProbe && !webDm && !update) return json({ ok: true })

    // Built in from the beginning (owner, 2026-12-23):
    // reactions must not wait on anyone remembering a
    // setup command. On the first update of a cold start,
    // read the webhook back; if Telegram is not yet
    // delivering message_reaction and my_chat_member,
    // set the webhook with the full list. Idempotent:
    // once the list matches, this costs one getWebhookInfo
    // per cold start and never calls setWebhook again.
    // /reactions_on stays as a manual override only.
    if (update && !(globalThis as Record<string, unknown>).__yondeWebhookChecked) {
      ;(globalThis as Record<string, unknown>).__yondeWebhookChecked = true
      try {
        const info = await tg(botToken, 'getWebhookInfo', {}) as { result?: { allowed_updates?: string[] } } | null
        const have = info?.result?.allowed_updates ?? []
        // The command menu heals the same way (owner,
        // 2026-12-23): /card, /quiz and /score shipped as
        // commands but never reached the menu, because the
        // menu is a registration of its own and nobody
        // re-registered it. If /card is missing from
        // Telegram's list, register the full list.
        try {
          const cmds = await tg(botToken, 'getMyCommands', {}) as { result?: Array<{ command: string }> } | null
          const names = (cmds?.result ?? []).map((c) => c.command)
          if (!names.includes('card') || !names.includes('jlpt') || !names.includes('koe')) {
            await tg(botToken, 'setMyCommands', {
              commands: [
                { command: 'koe', description: 'Talk with Koe, your Sensei' },
                { command: 'read', description: 'Send me a passage at my level' },
                { command: 'card', description: 'Next kanji card: read it, tap the reading' },
                { command: 'listen', description: 'Heard Words: I keep only the words you hear' },
                { command: 'stop', description: 'Stop listening (Heard Words session)' },
                { command: 'level', description: 'Tell Hori your level (one tap)' },
                { command: 'app', description: 'Open Yonde: sessions, checkup, calls' },
                { command: 'help', description: 'What I can do' },
              ],
            })
          }
        } catch { /* fail-open: the menu heals on a later cold start */ }
        if (!have.includes('message_reaction') || !have.includes('my_chat_member')) {
          await tg(botToken, 'setWebhook', {
            url: 'https://rcckuxwvqgtyvovwpxaw.supabase.co/functions/v1/reader-bot',
            secret_token: webhookSecret,
            allowed_updates: ['message', 'callback_query', 'message_reaction', 'my_chat_member'],
          })
        }
      } catch { /* fail-open: the webhook heals on a later cold start */ }
    }

    const logEvent = async (userId: string, type: string, payload: Record<string, unknown>) => {
      const { error } = await supabaseAdmin.from('metrics_events').insert({ user_id: userId, type, payload })
      if (error) console.error(`reader-bot: metrics insert failed type=${type}`)
    }

    const linkByChat = async (chatId: number) => {
      const { data } = await supabaseAdmin
        .from('telegram_links')
        .select('user_id, chat_id, username, declared_band, declared_at, fit_step, last_good_step, comfy_streak')
        .eq('chat_id', chatId)
        .maybeSingle()
      return data
    }

    // Reactions that teach (issue #53): every message the
    // bot sends that a reaction can act on is registered
    // here, kind + ref, so a later message_reaction update
    // knows what it hit. Fail-open by design: a failed
    // registration only costs that message its reactions,
    // never the send itself.
    const recordReactionTarget = async (
      chatId: number,
      messageId: number,
      kind: 'card' | 'passage' | 'round' | 'tutor',
      ref: string,
      ownerUserId?: string | null,
      replace = false,
    ) => {
      if (!chatId || !messageId || !ref) return
      try {
        const { error } = await supabaseAdmin.from('reaction_targets')
          .upsert({
            chat_id: chatId, message_id: messageId, kind, ref,
            owner_user_id: ownerUserId ?? null,
          }, { onConflict: 'chat_id,message_id', ignoreDuplicates: !replace })
        if (error) console.error('reader-bot: reaction target write failed', error.message)
      } catch (err) {
        console.error('reader-bot: reaction target write failed', err)
      }
    }

    // The Telegram-side declaration in resolveBand's input shape.
    const declaredOf = (link: { declared_band?: string | null; declared_at?: string | null } | null | undefined) => ({
      band: link?.declared_band ?? null,
      at: link?.declared_at ?? null,
    })

    const loadState = async (userId: string) => {
      const { data } = await supabaseAdmin
        .from('learner_state')
        .select('state, updated_at')
        .eq('user_id', userId)
        .maybeSingle()
      return data // { state, updated_at } | null
    }

    // Bot language (Doc 16 §5 amendment #11): the app's language
    // slice is the single source of truth — no bot-side storage.
    // Handlers that already hold a state row resolve from it
    // directly (languageFromState); the helpers below are for the
    // handlers that do not, and each performs the one resolution
    // read for that update. The resolved value is then threaded
    // through opts.lang so nested serves never resolve twice.
    // Unlinked users and a missing slice resolve to 'en'.
    const langForUser = async (userId: string): Promise<BotLang> =>
      languageFromStateRow(await loadState(userId))
    const langForLink = async (
      link: { user_id?: string | null } | null | undefined,
    ): Promise<BotLang> => (link?.user_id ? await langForUser(link.user_id) : 'en')

    // Pre-link language (integration audit): an unlinked chat has
    // no state slice to resolve from, so its explainer speaks the
    // language Telegram itself reports for the sender
    // (language_code on the update's from) — fr/ja when Telegram
    // says so, English otherwise. Linked chats never use this:
    // their app choice stays the single source.
    const telegramLang = (): BotLang => {
      const u = update as Record<string, unknown> | null
      const msgFrom = ((u?.message ?? {}) as Record<string, unknown>).from as Record<string, unknown> | undefined
      const cbFrom = ((u?.callback_query ?? {}) as Record<string, unknown>).from as Record<string, unknown> | undefined
      const code = (msgFrom?.language_code ?? cbFrom?.language_code) as unknown
      return code === 'fr' || code === 'ja' ? code : 'en'
    }

    // The calibrated known set (Doc 16 §5 amendment): queue fronts +
    // Twin personal vocab + below-band deck credit. The credit follows
    // the resolved band basis (resolveBand, amendment #3): it exists
    // with a DIAGNOSIS — the checkup certifies the vocabulary below
    // the band — OR with a DECLARED band, the one-tap starting belief
    // the learner states in Telegram (self-assessment is the same
    // graded-reader assumption, owned by the learner; the gate still
    // validates every passage, and a diagnosis overrides the tap
    // whenever one exists). With neither basis there is no credit:
    // the set is queue-only and conservative. hasDiagnosis stays
    // diagnosis-only, for copy that speaks about the checkup itself.
    // (Personal vocab has no stored list yet — twin.vocab is derived
    // stats — so it contributes nothing today; the parameter stays
    // plumbed for when the Twin grows one.)
    const knownFor = (
      state: Record<string, unknown>,
      declared?: { band?: string | null; at?: string | null } | string | null,
      serveTap?: string | null,
    ) => {
      const queue = Array.isArray(state.queue) ? state.queue : []
      const estimate = (state.diagnosis as Record<string, unknown> | undefined)?.jlptEstimate
      // Amendment #7: the declaration has TWO stores (the Telegram
      // row passed in here, and learner_state.state.declaredLevel,
      // the app's same-shaped write) and resolveBand is the one
      // choke point that reconciles them — latest timestamp wins,
      // raw 'N7' normalizes to N5 + joke there and only there.
      const stateDeclared = (state.declaredLevel ?? null) as { band?: unknown; at?: unknown } | null
      const { band: resolvedBand, source: bandSource, joke: isJoke } = resolveBand({
            declaredBand: typeof declared === 'string' ? declared : (declared?.band ?? null),
        declaredAt: declared && typeof declared === 'object' ? (declared.at ?? null) : null,
        stateDeclaredBand: typeof stateDeclared?.band === 'string' ? stateDeclared.band : null,
        stateDeclaredAt: typeof stateDeclared?.at === 'string' ? stateDeclared.at : null,
        serveTap: serveTap ?? null,
      })
      const joke = isJoke === true
      const hasDiagnosis = bandSource === 'diagnosis'
      const band = resolvedBand ?? 'N4' // gentle default; the footer says so
      const credit = resolvedBand ? deckCreditSet(DECK_LEVELS, resolvedBand) : null
      // Fit v2 (amendment #10): ENCOUNTERS — words the learner
      // genuinely met outside the queue (Anki ratings, Speed Cards
      // answers; synced into this same state document by the app).
      // They ride buildKnownSet's personal-vocab slot: FULL proven
      // credit, deliberately unlike the deck credit below them,
      // which stays an assumption. Malformed entries are dropped
      // here; buildKnownSet trims again.
      const encounters = (Array.isArray(state.encounters) ? state.encounters : [])
        .filter((w): w is string => typeof w === 'string')
      const known = buildKnownSet(queue, encounters, credit)
      // Foundations pace is DERIVED, never stored: the winning
      // declaration is raw 'N7' AND no diagnosis exists (a diagnosis
      // overrides band, joke AND pace — resolveBand already put it
      // in charge). While it holds, the ratchet needs double the
      // proof (FOUNDATIONS_COMFY_TARGET) and fitted serves run
      // gentlest-first until the first ratchet completes.
      const pace = (bandSource === 'declared' || bandSource === 'tap') && joke ? 'foundations' : 'standard'
      // basisBand is the resolved band itself (null when 'none'):
      // adaptive fit (amendment #4) shifts the SERVE band from it,
      // while credit above keeps following the basis untouched.
      return { queue, known, encounters, hasDiagnosis, band, bandSource, basisBand: resolvedBand, joke, pace }
    }

    // Heard Words seeding (Doc 22): the learner's heard words
    // from the last 7 days (aggregated across days), minus the
    // ones already known, become the foundry's target list.
    // Best-effort by construction — any failure returns [] and
    // generation proceeds exactly as before.
    const heardTargets = async (userId: string, known: Set<string>): Promise<string[]> => {
      try {
        const cutoff = new Date(new Date(`${ambientDay()}T00:00:00Z`).getTime() - 6 * 86400000).toISOString().slice(0, 10)
        const { data } = await supabaseAdmin
          .from('heard_words')
          .select('item, kind, count')
          .eq('user_id', userId)
          .gte('day', cutoff)
        if (!data) return []
        const totals = new Map<string, { item: string; kind: string; count: number }>()
        for (const row of data as { item: string; kind: string; count: number }[]) {
          const cur = totals.get(row.item)
          if (cur) cur.count += row.count
          else totals.set(row.item, { item: row.item, kind: row.kind, count: row.count })
        }
        return selectHeardTargets([...totals.values()], known)
      } catch {
        return []
      }
    }

    // ---------- R0.5 generation fallback ----------
    // Runs ONLY when the bank pick failed. One sequence per /read,
    // behind a per-user cooldown read from the generation events
    // themselves (passage_generated / generation_failed within the
    // last 10 minutes suppress a new sequence — cost discipline).
    const tryGenerate = async (
      link: { user_id: string },
      state: Record<string, unknown>,
      known: Set<string>,
      band: string,
      maxAttempts: number = GEN_MAX_ATTEMPTS,
    ): Promise<{ picked: { passage: Record<string, unknown>; ratio: number } | null; attempted: boolean; reason: string | null }> => {
      const since = new Date(Date.now() - GEN_COOLDOWN_MS).toISOString()
      const { data: recentGen } = await supabaseAdmin
        .from('metrics_events')
        .select('id')
        .eq('user_id', link.user_id)
        // Successes only (2026-11-10): the cooldown is cost
        // discipline for generated passages, but counting
        // FAILURES locked the learner out for ten minutes
        // after every failed serve — the retry could never
        // succeed, and nothing on screen said why.
        .in('type', ['passage_generated'])
        .gte('created_at', since)
        .limit(1)
      if (!shouldGenerate(null, !recentGen || recentGen.length === 0)) {
        return { picked: null, attempted: false, reason: 'cooldown' }
      }

      const topic = topicFor(state, link.user_id)
      const targets = await heardTargets(link.user_id, known)
      const chars = GEN_LENGTH_BY_BAND[band] ?? 200
      const models = await genModelsLive()
      // Rotate the starting model per serve (2026-11-10):
      // when one provider's free pool is in a 429 storm, the
      // next serve knocks on a different door first instead
      // of burning its best attempts in the same storm.
      const modelOffset = Math.floor(Math.random() * models.length)
      let forbidden: string[] = []
      let calls = 0
      let lastReason: string | null = null
      let lastModel = ''
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        lastModel = models[(attempt - 1 + modelOffset) % models.length]
        const { text: draft, reason } = await generateDraft(band, topic, chars, forbidden, lastModel, targets)
        if (draft === null) {
          // Amendment #7: a failed draft CONSUMES the attempt and
          // the loop retries — the old code broke on the first null,
          // so one bad response (an overlong draft, a hiccup) ended
          // the whole sequence and production never produced a
          // single foundry passage. Only a missing key is hopeless:
          // it stops at once instead of burning the sequence.
          lastReason = reason
          console.error(`reader-bot: generation attempt ${attempt} produced no draft reason=${reason}`)
          if (reason === 'no_key') break
          // A 429 is a rate limit, not a refusal: give the pool
          // a breath before the next attempt instead of burning
          // the whole chain inside a second (2026-11-09: a 429
          // storm no-fitted the first user's Mini App open).
          if (reason === 'http_429' && attempt < maxAttempts) {
            await new Promise((r) => setTimeout(r, 1200 * attempt))
          }
          continue
        }
        calls++
        const tokens = segmentText(draft)
        const verdict = evaluateDraft(tokens, known)
        if (verdict.accept) {
          const passageId = `foundry-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
          // Candidates from the accepted unknowns, by headword (the
          // send/mining contract), with dictionary reading + gloss
          // where the deck gloss resolves them.
          const candidates = verdict.unknowns.map((head) => {
            const surface = tokens.find((t) => t.h === head)?.s ?? head
            const gloss = (DECK_GLOSS as Record<string, { reading: string; meaning: string }>)[head]
            return {
              word: draft.includes(head) ? head : surface,
              reading: gloss?.reading ?? '',
              meaning: gloss?.meaning ?? '',
              h: head,
            }
          })
          const passage: Record<string, unknown> = {
            id: passageId,
            band,
            topic,
            text: draft,
            tokens,
            new_word_candidates: candidates,
            source: 'foundry',
          }
          // Cache it back into the bank, bank-first for the next
          // learner (Doc 16 §4). Best-effort: a failed insert (e.g.
          // migration 00010 not yet applied) must not cost this
          // learner the passage she is already holding.
          const { error: insertError } = await supabaseAdmin.from('reading_passages').insert(passage)
          if (insertError) console.error('reader-bot: foundry passage cache insert failed')
          await logEvent(link.user_id, 'passage_generated', {
            passageId, band, topic, attempts: attempt, ratio: Math.round(verdict.ratio * 1000) / 1000, model: lastModel,
            seeded: verdict.unknowns.filter((u) => targets.includes(u)).length, seededTargets: targets.length,
          })
          return { picked: { passage, ratio: verdict.ratio }, attempted: true, reason: null }
        }
        forbidden = nextForbiddenList(forbidden, verdict.unknowns)
        lastReason = 'gate_rejected'
      }
      // The reason rides the event (amendment #7): the NEXT silent
      // failure must be diagnosable from the metrics alone.
      await logEvent(link.user_id, 'generation_failed', { band, topic, attempts: calls, reason: lastReason, model: lastModel })
      return { picked: null, attempted: true, reason: lastReason }
    }

    // ---------- voice out ----------
    // After a passage TEXT send, the passage also arrives as a
    // Telegram voice note (Doc 16, 2026-11-06 late). Cached rows
    // (voice_file_id, migration 00014) resend by file_id — free and
    // instant. A fresh synthesis uploads once and the file_id is
    // stored back (best-effort).
    //
    // Amendment #6 (2026-11-07): Edge TTS refuses THIS function's
    // datacenter egress (the same block the `tts` function hit —
    // Doc 17), so the direct synthesis below is a lottery ticket,
    // not a route. When it produces nothing, the passage is queued
    // for the VM Voice Worker instead (voice_jobs, migration
    // 00016): the worker synthesizes from an egress Microsoft
    // answers, voice-queue stores the audio in the voice-cache
    // bucket, and the ?voicejob route delivers it moments later.
    // ANY failure along the way is a console line, never a
    // user-facing error: voice enhances the passage; the text is
    // the passage.
    // Returns true when a worker job now covers this passage (one
    // already live, or a fresh insert) — the caller can then skip
    // every other synthesis route (integration audit: the worker
    // is the route that works from a reachable egress).
    const enqueueVoiceJob = async (chatId: number, passage: Record<string, unknown>): Promise<boolean> => {
      try {
        const passageId = String(passage.id ?? '')
        const text = spokenPassageText(passage)
        if (!passageId || !text) return false
        // One live job per passage is enough: a pending/claimed job
        // will produce the audio, and a done one is awaiting (or
        // retrying) delivery through the dispatch sweep. A failed
        // job does NOT block a fresh enqueue — the next send of
        // this passage retries the worker.
        const { data: live } = await supabaseAdmin
          .from('voice_jobs')
          .select('id')
          .eq('passage_id', passageId)
          .in('status', ['pending', 'claimed', 'done'])
          .limit(1)
        if (live && live.length > 0) return true
        const { error } = await supabaseAdmin
          .from('voice_jobs')
          .insert({ passage_id: passageId, chat_id: chatId, text })
        if (error) {
          console.error('reader-bot: voice job enqueue failed')
          return false
        }
        await pokeWorker(supabaseAdmin)
        return true
      } catch (err) {
        console.error('reader-bot: voice job enqueue failed', err)
        return false
      }
    }

    // Returns the Telegram message id when this call sent
    // the voice itself (the worker path returns 0; its
    // delivery registers its own reaction target, issue
    // #53), so the caller can register the audio message
    // as a reaction target.
    const sendPassageVoice = async (chatId: number, passage: Record<string, unknown>): Promise<number> => {
      try {
        const cached = typeof passage.voice_file_id === 'string' ? passage.voice_file_id : ''
        if (cached) {
          const res = await tg(botToken, 'sendVoice', { chat_id: chatId, voice: cached }) as { result?: { message_id?: number } } | null
          return Number(res?.result?.message_id ?? 0)
        }
        // Worker first (integration audit): direct Edge synthesis
        // from this function's egress is a known dead route — it
        // burned time on every uncached passage before falling
        // through to the worker anyway. Enqueue first; the direct
        // attempt below survives only as the last resort when no
        // job could be queued.
        if (await enqueueVoiceJob(chatId, passage)) return 0
        const bytes = await synthesizeSpeechOgg(spokenPassageText(passage))
        if (bytes) {
          const form = new FormData()
          form.append('chat_id', String(chatId))
          form.append('voice', new Blob([bytes], { type: 'audio/ogg' }), 'passage.ogg')
          const res = await fetch(`https://api.telegram.org/bot${botToken}/sendVoice`, {
            method: 'POST',
            body: form,
          })
          const body = await res.json().catch(() => null)
          const fileId = body?.result?.voice?.file_id
          if (body?.ok && typeof fileId === 'string') {
            passage.voice_file_id = fileId // in case this row sends again in-process
            const { error } = await supabaseAdmin
              .from('reading_passages')
              .update({ voice_file_id: fileId })
              .eq('id', String(passage.id))
            if (error) console.error('reader-bot: voice_file_id cache write failed')
            return Number(body?.result?.message_id ?? 0)
          }
          console.error(`reader-bot: sendVoice upload failed status=${res.status}`)
        }
        // The direct attempt was already the fallback (the worker
        // enqueue above failed) — one last enqueue try, then voice
        // simply waits for the next send of this passage.
        await enqueueVoiceJob(chatId, passage)
        return 0
      } catch (err) {
        console.error('reader-bot: passage voice send failed', err)
        return 0
      }
    }

    // ---------- /read ----------
    // opts.fromLevelTap: this serve ANSWERS a level tap, so the ask
    // below must not fire again inside it. opts.forceStarter: the
    // tap was 'Not sure' — serve the starter track even if the
    // census alone would not call this learner cold. opts
    // .declaredBand overrides the row's value (the level callback
    // has just written it; the serve should not depend on re-read
    // timing). opts.kind = 'morning': a dispatch serve (R1) — the
    // caller has already verified basis + due-ness, the greeting
    // line precedes the passage, and the passage_sent payload is
    // tagged so tomorrow's dispatch can see today's. opts
    // .againPassageId (amendment #7): re-serve THIS passage — the
    // learner tapped Read It Again on the no-fit reply; the gate
    // re-verifies it below before anything is sent.
    // Returns an outcome word (integration audit): 'sent' when a
    // passage went out, otherwise the reason it did not —
    // 'not_linked' | 'need_level' | 'shelf_empty' | 'nofit_recent'
    // | 'nofit_no_words' | 'nofit_gate'. The morning dispatch logs
    // it per due learner (dispatch_outcome), so a {due:1, sent:0}
    // morning is diagnosable from metrics alone instead of silent.
    const handleRead = async (
      chatId: number,
      opts: { declaredBand?: string | null; declaredAt?: string | null; fromLevelTap?: boolean; forceStarter?: boolean; kind?: string; againPassageId?: string; lang?: BotLang; interactive?: boolean } = {},
    ): Promise<string> => {
      const link = await linkByChat(chatId)
      if (!link) {
        await sendMessage(botToken, chatId, bt(telegramLang(), 'link.explainer'))
        return 'not_linked'
      }
      const declaredBand = opts.declaredBand !== undefined ? opts.declaredBand : (link.declared_band ?? null)
      const declaredAt = opts.declaredAt !== undefined ? opts.declaredAt : (link.declared_at ?? null)
      const row = await loadState(link.user_id)
      const state = (row?.state ?? {}) as Record<string, unknown>
      // Resolved ONCE for this serve: a caller that already
      // resolved the language for this update passes it in;
      // otherwise it comes from the state row just loaded — the
      // read this handler was already making, never a second one.
      const lang = opts.lang ?? languageFromState(state)
      const { queue, known, encounters, hasDiagnosis, band, bandSource, basisBand, joke, pace } = knownFor(state, {
        band: declaredBand,
        at: declaredAt,
      }, opts.serveTap ?? null)

      // Fit v2 (amendment #10): the rank keys every gated pick
      // below reads — seen kanji from PROVEN words only (queue
      // fronts ∪ encounters; the below-band deck credit inside
      // `known` contributes nothing here, because its glyphs were
      // assumed, never met), and the current batch — ungraduated
      // Reader-sourced queue words — whose re-use in a candidate
      // outranks even the new-kanji dose.
      const seenKanji = seenKanjiSet([
        ...queue.map((i) => (typeof i?.front === 'string' ? i.front : '')),
        ...encounters,
      ])
      const batchWords = currentBatchWords(queue)
      const fitOpts = { seenKanji, batchWords }

      // Adaptive fit (Doc 16 §5 amendment #4): /read aims at the
      // SERVE band — the basis band shifted by the learner's fit
      // step (serveBandFor, both fitting twins). The ±1 pick window
      // and the generation prompt follow the serve band; the deck
      // credit inside knownFor keeps following the BASIS band,
      // because credit certifies what the learner knows — the step
      // only chooses where in the window to aim. No basis → no
      // serve band → the gentle N4 default in `band` stands.
      const fitStep = Number(link.fit_step ?? 0) || 0
      const serveBand = bandSource === 'tap' ? basisBand : (serveBandFor(basisBand, fitStep) ?? band)

      // The level ask (Doc 16 §5 amendment #3): a linked learner
      // with NO band basis gets one question before any passage —
      // fitting to a level they never stated would be a guess, and
      // gating on the checkup is homework. The ask IS the /read
      // response in this state (never a standalone nag), and it
      // stops the moment a basis exists.
      if (!opts.fromLevelTap && shouldAskLevel({ ...link, declared_band: declaredBand }, bandSource)) {
        await sendMessage(botToken, chatId, bt(lang, 'level.ask'), { reply_markup: levelKeyboard(bt(lang, 'level.notSure')) })
        return 'need_level'
      }

      // Cold start (Doc 16 §5 amendment #2): no band basis of any
      // kind AND a known-content census under the limit = nothing to
      // fit against. For this learner the gated pick can fit nothing
      // and generation has nothing to validate against — /read runs
      // the starter track instead (below). A declared band is never
      // cold (amendment #3): the tap IS a basis.
      const cold = opts.forceStarter === true
        || (bandSource === 'none' && isColdStart(hasDiagnosis, countKnownContent(known)))

      const since = new Date(Date.now() - RECENT_DAYS * 86400000).toISOString()
      const { data: sentRows } = await supabaseAdmin
        .from('metrics_events')
        .select('payload, created_at')
        .eq('user_id', link.user_id)
        .eq('type', 'passage_sent')
        .gte('created_at', since)
      const recentIds = (sentRows || [])
        .map((r) => (r.payload as Record<string, unknown>)?.passageId)
        .filter((x): x is string => typeof x === 'string')
      // Last-sent time per recent passage — the re-read lane
      // below rotates by it (least-recently served first).
      const lastSentAt = new Map<string, string>()
      for (const r of sentRows || []) {
        const pid = (r.payload as Record<string, unknown>)?.passageId
        const at = (r as Record<string, unknown>)?.created_at
        if (typeof pid === 'string' && typeof at === 'string') {
          if (!lastSentAt.has(pid) || at > (lastSentAt.get(pid) as string)) lastSentAt.set(pid, at)
        }
      }

      const { data: bank, error: bankError } = await supabaseAdmin
        .from('reading_passages')
        .select('id, band, topic, text, tokens, new_word_candidates, source, voice_file_id, grammar')
      if (bankError || !bank) {
        console.error('reader-bot: passage bank fetch failed')
        await sendMessage(botToken, chatId, bt(lang, 'shelf.empty'), { reply_markup: continuationKeyboard(lang) })
        return 'shelf_empty'
      }

      let picked: { passage: Record<string, unknown>; ratio: number } | null = null
      let coldStart = false
      let again = false
      if (opts.againPassageId) {
        // Read It Again (amendment #7): re-serving a passage the
        // 14-day freshness exclusion benched is the LEARNER's
        // choice, never a gate change — the passage still has to
        // pass the SAME gate against today's known set and serve
        // band before it is sent. If the learner's words have moved
        // past it, /read says so and falls through to the normal
        // flow.
        const againRow = bank.find((p) => String(p.id) === opts.againPassageId)
        const verified = againRow
          ? pickPassage([againRow as unknown as Record<string, unknown>], known, serveBand, [], fitOpts)
          : null
        if (againRow && verified) {
          picked = { passage: againRow as unknown as Record<string, unknown>, ratio: verified.ratio }
          again = true
        } else {
          await sendMessage(botToken, chatId, bt(lang, 'again.noLongerFits'))
        }
      }
      // Foundations pace (amendment #7): until the first ratchet
      // completes, fitted serves run GENTLEST-FIRST (pickGentle —
      // same window, same gate, starter order), so the earliest
      // reads are the kindest ones that honestly fit. The first
      // ratchet is visible in the step state itself: any step
      // movement (a trial fit_step, a settled last_good_step) means
      // it has fired and normal closest-to-target order resumes.
      const gentleActive = pace === 'foundations'
        && fitStep <= 0
        && (Number(link.last_good_step ?? 0) || 0) <= 0
      if (!picked && cold) {
        // Starter track FIRST for a cold learner (Doc 16 §5
        // amendment #2): a labelled low-band passage whose mined
        // words become the first real known set. The gate is not
        // consulted — with ~no known words it cannot pass anything,
        // which is the dead end this track exists to end. Starter
        // SELECTION also ignores the adaptive fit step in v1
        // (amendment #4): the starter shelf is the floor, not a
        // stretch target — but starter sends carry the feedback
        // row like every send, and their taps move the same step
        // state the fitted path reads.
        const starter = pickStarter(bank, known, recentIds)
        if (starter) {
          picked = {
            passage: starter.passage as Record<string, unknown>,
            ratio: passageRatio(starter.passage.tokens, known),
          }
          coldStart = true
        }
      }
      if (!picked) {
        const fit = gentleActive
          ? (pickGentle(bank, known, serveBand, recentIds, fitOpts) ?? pickPassage(bank, known, serveBand, recentIds, fitOpts))
          : pickPassage(bank, known, serveBand, recentIds, fitOpts)
        if (fit) picked = { passage: fit.passage as Record<string, unknown>, ratio: fit.ratio }
      }
      if (!picked && !cold) {
        // Re-read lane (2026-11-15; mornings joined 2026-11-16):
        // the 14-day freshness exclusion is a PROACTIVE-serve
        // rule — it keeps the morning dispatch from repeating
        // itself. A learner standing here tapping Next Passage
        // or Push Me is asking for a passage NOW; when every
        // fitting passage is recent (a keen reader, a small
        // shelf), serving the least-recent fit again — framed
        // honestly as a re-read — beats a minute in the
        // generation lottery that usually ends at the same
        // shelf. Receipts: by 2026-11-15 all eight passages
        // that fit the owner were inside the window, so every
        // tap dug through generation first ("Hori digging
        // through the shelves takes too long", on every
        // surface). Push Me (fit step up) takes the HARDEST
        // fitting re-read — the lowest known ratio, the most
        // new material; a plain Next takes the least-recently
        // served.
        // Mornings (owner, 2026-11-16: "it does not send the
        // fresh passage everyday anymore"): the old morning
        // anti-repeat cycle — holdback card, then that one
        // passage as a re-read, then silence — fixated on the
        // single best-ratio recent fit and produced card-only
        // and silent mornings (2026-11-16: card at 08:01,
        // silence either side, no passage). A morning now
        // takes this lane too, always on the plain rotation
        // rule: the least-recently served fit, so a passage
        // arrives every morning and the same one repeats only
        // after the whole shelf has rotated. The anti-repeat
        // card below survives only for a true no-fit, when
        // nothing fits even counting recents.
        const recentRows = bank.filter((pg) => recentIds.includes(String(pg.id)))
        if (recentRows.length > 0) {
          const fits: Array<{ passage: Record<string, unknown>; ratio: number }> = []
          const excluded: string[] = []
          for (let i = 0; i < recentRows.length; i++) {
            const fit = pickPassage(recentRows as Array<Record<string, unknown>>, known, serveBand, excluded, fitOpts)
            if (!fit) break
            fits.push({ passage: fit.passage as Record<string, unknown>, ratio: fit.ratio })
            excluded.push(String(fit.passage.id))
          }
          if (fits.length > 0) {
            // Rotation guard: never serve the passage that was
            // served most recently AGAIN on the very next tap
            // (unless it is the only fit). Without this, the
            // Push Me hardest-rule re-picks the same passage
            // forever — the owner's second tap at 12:11 JST
            // got city hall twice in 33 seconds.
            let pool = fits
            if (fits.length > 1) {
              const newestId = [...lastSentAt.entries()].sort((a, b) => (b[1] > a[1] ? 1 : -1))[0]?.[0]
              const rest = fits.filter((f) => String(f.passage.id) !== newestId)
              if (rest.length > 0) pool = rest
            }
            const chosen = fitStep >= 1 && opts.kind !== 'morning'
              ? pool.reduce((a, b) => (b.ratio < a.ratio ? b : a))
              : pool.reduce((a, b) => ((lastSentAt.get(String(b.passage.id)) ?? '') < (lastSentAt.get(String(a.passage.id)) ?? '') ? b : a))
            picked = { passage: chosen.passage, ratio: chosen.ratio }
            again = true
          }
        }
      }
      // Interactive serves (a tap is waiting: /read, Next
      // Passage, Push Me, the level doors) show a working note
      // the moment the slow part starts — generation can burn
      // the better part of a minute in the free-model lottery,
      // and a silent bot reads as a dead button (the owner's
      // 2026-11-11 report: "Next passage does not fire
      // anything", ~51 s of nothing before the reply landed).
      // The note is deleted at every exit below; interactive
      // serves also get a shorter generation budget (3
      // attempts) — a person is watching this clock, while
      // the morning dispatch keeps the full six.
      let workingMsgId: number | null = null
      const clearWorking = async () => {
        if (workingMsgId === null) return
        const id = workingMsgId
        workingMsgId = null
        try {
          await tg(botToken, 'deleteMessage', { chat_id: chatId, message_id: id })
        } catch { /* the note is furniture; never fail a serve over it */ }
      }
      if (opts.interactive && !picked && !cold) {
        const noteRes = await sendMessage(botToken, chatId, bt(lang, 'read.working')) as Record<string, unknown> | null
        const mid = (noteRes?.message_id ?? (noteRes?.result as Record<string, unknown> | undefined)?.message_id) as number | undefined
        if (typeof mid === 'number') workingMsgId = mid
      }
      let genOutcome: { attempted: boolean; reason: string | null } = { attempted: false, reason: null }
      if (!picked && !cold) {
        // R0.5: fitted generation — the bank was never written to
        // the 95% rule, so most learners fit nothing in it. A draft
        // that passes the SAME gate joins through the SAME send path
        // below; one that cannot pass is never sent. Skipped when
        // cold: generation validates drafts against the known set,
        // and against ~nothing every verdict is meaningless — the
        // spend buys rejections, not passages.
        const gen = await tryGenerate(link, state, known, serveBand, opts.interactive ? 3 : GEN_MAX_ATTEMPTS)
        genOutcome = { attempted: gen.attempted, reason: gen.reason }
        if (gen.picked) picked = gen.picked
      }
      if (!picked) {
        // Amendment #7: the no-fit reply names the TRUE reason,
        // computed from the same facts the pick just saw — never
        // the old generic dead end. Case one: the 14-day freshness
        // exclusion is itself the blocker — an in-gate passage
        // exists, but the learner read it recently. The exclusion
        // exists for freshness, not safety, so the learner can
        // lift it for that one passage: Read It Again.
        const recentFit = !cold && queue.length > 0
          ? pickPassage(
            bank.filter((p) => recentIds.includes(String(p.id))),
            known,
            serveBand,
            [],
            fitOpts,
          )
          : null
        if (recentFit) {
          const againPassage = recentFit.passage as Record<string, unknown>
          // Morning anti-repeat (2026-11-11): the card below is
          // the right answer to a /read the learner ASKED for,
          // but as a proactive morning message it must never
          // repeat verbatim — the owner received this identical
          // card on consecutive mornings while generation kept
          // failing. Morning rule: the card goes out at most
          // once per passage per three days; after that the
          // held passage itself is served as a re-read (a real
          // passage beats a repeated apology), and if it was
          // already re-served within three days the morning
          // stays silent rather than nagging a third time.
          if (opts.kind === 'morning') {
            const since = new Date(Date.now() - 3 * 86400000).toISOString()
            const { data: cardRows } = await supabaseAdmin
              .from('metrics_events')
              .select('id')
              .eq('user_id', link.user_id)
              .eq('type', 'passage_heldback')
              .eq('payload->>passageId', String(againPassage.id))
              .gte('created_at', since)
              .limit(1)
            if (cardRows && cardRows.length > 0) {
              const { data: servedRows } = await supabaseAdmin
                .from('metrics_events')
                .select('id')
                .eq('user_id', link.user_id)
                .eq('type', 'passage_sent')
                .eq('payload->>passageId', String(againPassage.id))
                .gte('created_at', since)
                .limit(1)
              if (servedRows && servedRows.length > 0) return 'nofit_recent_repeat'
              picked = { passage: againPassage, ratio: recentFit.ratio }
              again = true
            }
          }
          if (!picked) {
            await clearWorking()
            await logEvent(link.user_id, 'passage_heldback', {
              passageId: String(againPassage.id),
              kind: opts.kind ?? 'read',
            })
            await sendMessage(
              botToken,
              chatId,
              bt(lang, 'nofit.recent', {
                topic: esc(String(againPassage.topic || bt(lang, 'passage.defaultTopic'))),
              }),
              {
                reply_markup: appKeyboard(lang, [
                  [{ text: bt(lang, 'nofit.readAgainButton'), callback_data: `again:${String(againPassage.id)}` }],
                ], 'session'),
              },
            )
            return 'nofit_recent'
          }
        }
        if (!picked && queue.length === 0) {
          await clearWorking()
          await sendMessage(
            botToken,
            chatId,
            bt(lang, 'nofit.noSyncedWords'),
            { reply_markup: appKeyboard(lang, [], 'session') },
          )
          return 'nofit_no_words'
        }
        // Case two: the bank genuinely runs ahead of this learner's
        // words at their band. Say exactly that, own the generation
        // outcome when one was attempted, and name the nearest
        // useful action. (Not cold, has words, still nothing fits,
        // and NO band basis at all — bandSource 'none': no
        // diagnosis, no declaration — the checkup is named as the
        // switch that turns level-fitting on; the starter track
        // above already covers the truly cold, and a declared
        // learner already has a basis.)
        if (!picked) {
        let noFit = bt(lang, 'nofit.base')
        if (genOutcome.attempted && genOutcome.reason !== 'cooldown') {
          noFit += bt(lang, 'nofit.generated')
        }
        noFit += bt(lang, 'nofit.forward')
        if (!cold && bandSource === 'none') noFit += bt(lang, 'checkup.switch')
        // Exact door: the copy names a study session as the way
        // forward, so the button lands on the session itself.
        await clearWorking()
        await sendMessage(botToken, chatId, noFit, { reply_markup: appKeyboard(lang, [], 'session') })
        return 'nofit_gate'
        }
      }

      const passage = picked.passage as Record<string, unknown>
      const rawCandidates = Array.isArray(passage.new_word_candidates)
        ? (passage.new_word_candidates as { word: string; reading: string; meaning: string; h?: string }[])
        : []
      // A starter is sent with the CAPPED candidate list (Doc 16 §5
      // amendment #2): level-ordered (easiest first), at most 12, so
      // bolding shows the most learnable words and the matching Mine
      // can never flood a brand-new queue. Fitted sends keep the
      // bank's own list untouched.
      const candidates = coldStart ? capCandidates(withCandidateLevels(passage)) : rawCandidates
      // New-word selection matches by HEADWORD (Doc 16 §5): a candidate
      // whose dictionary form is already known — queued, or credited
      // below the learner's band — is not new, whatever surface the
      // passage used.
      const newWords = candidates.filter((c) => c.word && !known.has(c.h || c.word))
      const pct = Math.round(picked.ratio * 100)

      // The footer names the fitting basis (Doc 16 §5 labelling):
      // with a diagnosis, the learner's level (via below-band deck
      // credit) and their queue; with a declared band, the level
      // THEY stated and their queue — the wording says the band
      // came from their tap, never from a measurement; with no
      // basis, the queue only. The copy must never claim level
      // fitting that did not happen, on a basis that did not
      // happen. A starter gets its own footer for the same reason:
      // no fit was measured, so none is claimed (amendment #2).
      const passageTokens = Array.isArray(passage.tokens) ? passage.tokens : []
      const newKanji = coldStart ? [] : passageNewKanji(passageTokens, seenKanji)
      const recycledBatch = !coldStart && passageRecyclesBatch(passageTokens, batchWords)
      // The footer names the fitting basis (Doc 16 §5 labelling):
      // with a diagnosis, the learner's level (via below-band deck
      // credit) and their queue; with a declared band, the level
      // THEY stated and their queue — the wording says the band
      // came from their tap, never from a measurement; with no
      // basis, the queue only. The copy must never claim level
      // fitting that did not happen, on a basis that did not
      // happen. A starter gets its own footer for the same reason:
      // no fit was measured, so none is claimed (amendment #2).
      // Adaptive fit (amendment #4): when the step is off zero the
      // footer says so in plain language — a stretch is named as a
      // stretch (with the way back named too), a gentler notch as
      // settling. Basis labelling above stays the basis; this line
      // is about where the fit AIMED today. Starters never claim
      // it: their selection ignores the step in v1. Fit v2 footer
      // honesty (amendment #10): the new-kanji dose is said out
      // loud — carrying new kanji is the POINT of the passage (the
      // goal is to know more), and the readings block below is
      // where those kanji wait. A batch-recycle pick says so too —
      // only when this passage truly re-uses batch words. Starters
      // skip both lines: their footer already explains that no fit
      // was measured. botFittedFooter (i18n.ts) composes all of
      // this in the learner's language from the same facts.
      // Footer cadence (2026-11-11, the owner's ruling: this
      // explanation is learn-once information — "user might
      // need to know this only once or on a few occasions").
      // The FULL footer rides the first three fitted sends
      // and every tenth after that; every other send gets
      // the one-line micro footer (band · ~pct · new words
      // · new kanji). The count is the learner's prior
      // passage_sent total, read before this send logs its
      // own.
      let footerStyle = 'full'
      if (!coldStart) {
        const { count: priorSends } = await supabaseAdmin
          .from('metrics_events')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', link.user_id)
          .eq('type', 'passage_sent')
        const n = priorSends ?? 0
        footerStyle = n < 3 || n % 10 === 9 ? 'full' : 'micro'
      }
      const footerText = coldStart
        ? bt(lang, 'starter.footer')
        : botFittedFooter(lang, {
          bandSource,
          band,
          pct,
          newWordCount: newWords.length,
          joke,
          fitStep,
          basisBand,
          newKanjiCount: newKanji.length,
          recycledBatch,
          style: footerStyle,
        })
      // Kanji readings breakdown (amendment #9): EVERY kanji-bearing
      // word in the passage, not just the new words — a word can be
      // "known" by deck credit while its kanji was never learned,
      // and the learner stares at glyphs, not headwords. Collapsed
      // in an expandable blockquote between the passage and the
      // footer, so the clean read comes first and help is one tap
      // away; omitted entirely when nothing qualifies. The stored
      // passage text is untouched — voice-out and scoring read it
      // raw, exactly as before.
      const glossBook = DECK_GLOSS as Record<string, { reading: string; meaning: string }>
      const readings = kanjiReadings(
        Array.isArray(passage.tokens) ? passage.tokens : [],
        (h: string) => glossBook[h]?.reading,
        // Amendment #13 (Landry, 2026-11-07): the meaning rides
        // with the reading — knowing how a word sounds is half
        // the aid; the gloss is the other half. Deck meanings are
        // English source data in every UI language.
        (h: string) => glossBook[h]?.meaning,
        // Amendment #14: compounds the deck does not carry as
        // headwords, resolved across the segmenter's token cuts
        // (面 + 談のお… → 面談） — deck first, then the JMdict
        // compound supplement.
        (w: string) => {
          const d = glossBook[w]
          if (d) return d
          const s = (JMDICT_COMPOUNDS as Record<string, [string, string]>)[w]
          return s ? { reading: s[0], meaning: s[1] } : null
        },
        // Amendment #35 (Landry's two-readings rule): the other
        // readings JMdict knows for the word, shown after the one
        // used in this text.
        (w: string) => (JMDICT_READINGS_ALT as Record<string, string[]>)[w],
      )
      const readingsBlock = readings.length > 0
        ? `<blockquote expandable>${bt(lang, 'passage.readingsHeader')}\n` +
          readings.map((r) => `${esc(r.word)} （<b>${esc(r.reading)}</b>${Array.isArray(r.alts) && r.alts.length ? ` / ${r.alts.map((a) => esc(a)).join(' / ')}` : ''}）${r.meaning ? ` — ${esc(r.meaning)}` : ''}`).join('\n') +
          '</blockquote>'
        : null
      // Step order (integration audit, hierarchy standard in text
      // form): the header names what arrived, ONE line says what
      // to do in order (① listen → ② read it aloud → ③ tap how it
      // felt), then the passage itself is the body, then the
      // detail (readings, footer) and the detailed voice
      // instruction last.
      // Display law (2026-11-09, the first user: "make the
      // reading passage very visible"): the header is bold and
      // the passage body rides in a blockquote — Telegram tints
      // it and bars its left edge, so the passage reads as the
      // main event of the chat, not as one more chat line. The
      // stored passage text is untouched; only the frame is new.
      const lines = [
        `<b>${bt(lang, 'passage.header', {
          topic: esc(String(passage.topic || bt(lang, 'passage.defaultTopic'))),
          band: esc(String(passage.band)),
        })}</b>`,
        bt(lang, 'passage.howTo'),
        '',
        `<blockquote>${renderPassage(String(passage.text), newWords)}</blockquote>`,
        ...(readingsBlock ? ['', readingsBlock] : []),
        // Grammar highlight (issue #48): the new pattern in
        // this text, named with its level, like the new
        // kanji. One pattern, the example sentence verbatim.
        ...((passage.grammar as { pattern?: string; level?: string; meaning?: string; example?: string } | null)?.pattern
          ? ['', `<b>Grammar · ${esc(String((passage.grammar as { level?: string }).level ?? ''))} ${esc(String((passage.grammar as { pattern?: string }).pattern))}</b>`,
            esc(String((passage.grammar as { meaning?: string }).meaning ?? '')),
            esc(String((passage.grammar as { example?: string }).example ?? ''))]
          : []),
        '',
        footerText,
        '',
        bt(lang, 'voice.instruction'),
      ]
      // Keyboard hierarchy (integration audit): the ONE primary
      // action first and alone — [Read It ✓], the completion tap;
      // the fit verdicts next ([Push Me 🔥] [Too Hard]); Mine
      // after them; the app door last, as the exit. The payloads
      // carry the passage id (fitCallback) so the handler can
      // dedupe — one tap per passage counts — and so Too Hard can
      // explain THAT passage. Read It ✓ is self-report, honestly:
      // a tap cannot verify a read — the voice-note read-aloud
      // (handleVoiceNote) is the performed proof, and both paths
      // share this dedupe so a passage is proven once, by voice
      // or by tap.
      const keyboardRows: Record<string, string>[][] = []
      keyboardRows.push([
        { text: bt(lang, 'passage.readIt'), callback_data: fitCallback('read', String(passage.id)) },
      ])
      keyboardRows.push([
        { text: bt(lang, 'passage.pushMe'), callback_data: fitCallback('up', String(passage.id)) },
        { text: bt(lang, 'passage.tooHard'), callback_data: fitCallback('hard', String(passage.id)) },
      ])
      if (newWords.length > 0) {
        keyboardRows.push([{ text: bt(lang, 'passage.mineButton'), callback_data: `mine:${String(passage.id)}` }])
      }
      // The Mini App row (R1): tap-a-word lives on the PWA /reader
      // page — chat text cannot do per-word taps — so every passage
      // keyboard ends with the door to it. The chat message stays
      // fully readable on its own; this is a door, never a toll.
      keyboardRows.push([
        { text: bt(lang, 'app.openReader'), web_app: { url: MINI_APP_READER_URL } },
      ])
      const extra: Record<string, unknown> = { reply_markup: { inline_keyboard: keyboardRows } }
      // A dispatch serve opens with the morning greeting — the one
      // sanctioned proactive line (Doc 16 §9) — then the passage.
      if (opts.kind === 'morning') {
        await sendMessage(botToken, chatId, bt(lang, 'morning.greeting'))
      }
      await clearWorking()
      const passageMsg = await sendMessage(botToken, chatId, lines.join('\n'), extra) as { result?: { message_id?: number } } | null
      // Reactions that teach (issue #53): the passage text
      // and its audio are reaction targets.
      await recordReactionTarget(chatId, Number(passageMsg?.result?.message_id ?? 0),
        'passage', String(passage.id), link.user_id)
      // Voice out: the passage as a voice note, AFTER the text —
      // hearing it is also the model for the learner's own read-
      // aloud proof (voice-in). Never blocks, never errors the
      // send: sendPassageVoice swallows its own failures.
      const voiceMsgId = await sendPassageVoice(chatId, passage)
      if (voiceMsgId) {
        await recordReactionTarget(chatId, voiceMsgId, 'passage', String(passage.id), link.user_id)
      }
      // Event names (Doc 16 §8): passage_sent is the R0 send event;
      // reading_opened belongs to the R1 Mini App and is NOT logged here.
      await logEvent(link.user_id, 'passage_sent', {
        surface: 'telegram',
        passageId: String(passage.id),
        band: String(passage.band),
        ratio: Math.round(picked.ratio * 1000) / 1000,
        newWords: newWords.length,
        // Starter sends are flagged so the funnel can tell the
        // on-ramp from fitted reads (Doc 16 §5 amendment #2).
        ...(coldStart ? { coldStart: true } : {}),
        // Read It Again re-serves are flagged too: a freshness
        // exclusion the learner chose to lift (amendment #7).
        ...(again ? { again: true } : {}),
        // Dispatch sends are tagged so the next morning's due
        // check can see them (and the funnel can tell a pushed
        // passage from a pulled one).
        ...(opts.kind === 'morning' ? { kind: 'morning' } : {}),
        // Fit v2 (amendment #10): the dose this serve carried and
        // whether it was a batch recycle — the funnel can then see
        // the learning loop turning, not just passages moving.
        ...(coldStart ? {} : { newKanji: newKanji.length, recycledBatch }),
      })
      // Kanji cards (2026-11-15): the kanji of this serve's
      // NEW WORDS join the learner's flash-card echo schedule —
      // the bot will show each of them many times, starting
      // today. (The dose words are the learning target; when a
      // serve carried no new words, its new glyphs register
      // instead.)
      const cardKanji = [...new Set(
        newWords.flatMap((c) => {
          const w = typeof c === 'string' ? c : String((c as { h?: string; word?: string })?.h || (c as { word?: string })?.word || '')
          return [...w].filter((ch) => /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/.test(ch))
        }),
      )]
      // Word cards (owner, 2027-01-02): the dose WORDS card too —
      // the word itself is the learning target, and a deck of
      // bare glyphs was repeating the same few kanji forever.
      const cardWords = (newWords as Array<{ word?: string; reading?: string; meaning?: string }>)
        .map((c) => ({
          w: String(c?.word ?? ''),
          r: String(c?.reading ?? ''),
          m: String(c?.meaning ?? ''),
        }))
        .filter(({ w }) => /[㐀-䶿一-鿿豈-﫿]/.test(w))
      await registerKanjiCards(link.user_id, cardWords.length ? [...cardWords, ...cardKanji] : newKanji)
      return 'sent'
    }

    // ---------- read-again + door callbacks (amendment #7) ----------
    // Read It Again rides the no-fit reply: the passage was benched
    // only by the 14-day freshness exclusion, and re-serving it is
    // the learner's choice — handleRead re-verifies it against the
    // unchanged gate before sending. The door callback is the
    // /start status reply's "Send Me a Passage" button: same serve
    // as /read, no new logic. Both verify ownership to the same
    // standard as every other callback.
    const handleAgain = async (cb: Record<string, unknown>) => {
      const cbId = String(cb.id ?? '')
      const from = (cb.from ?? {}) as Record<string, unknown>
      const message = (cb.message ?? {}) as Record<string, unknown>
      const chat = (message.chat ?? {}) as Record<string, unknown>
      const chatId = Number(chat.id)
      const passageId = String(cb.data ?? '').slice('again:'.length)

      const answer = (text: string) =>
        tg(botToken, 'answerCallbackQuery', { callback_query_id: cbId, text })

      const link = Number.isFinite(chatId) ? await linkByChat(chatId) : null
      if (!link || Number(from.id) !== chatId) {
        await answer(bt('en', 'common.notLinkedToast'))
        return
      }
      const lang = await langForUser(link.user_id)
      await answer(bt(lang, 'again.sending'))
      await handleRead(chatId, { againPassageId: passageId, lang })
    }

    const handleDoorRead = async (cb: Record<string, unknown>) => {
      const cbId = String(cb.id ?? '')
      const from = (cb.from ?? {}) as Record<string, unknown>
      const message = (cb.message ?? {}) as Record<string, unknown>
      const chat = (message.chat ?? {}) as Record<string, unknown>
      const chatId = Number(chat.id)

      const answer = (text: string) =>
        tg(botToken, 'answerCallbackQuery', { callback_query_id: cbId, text })

      const link = Number.isFinite(chatId) ? await linkByChat(chatId) : null
      if (!link || Number(from.id) !== chatId) {
        await answer(bt('en', 'common.notLinkedToast'))
        return
      }
      await answer('')
      await handleRead(chatId, { lang: await langForUser(link.user_id), interactive: true })
    }

    // ---------- voice-result actions (amendment #15) ----------
    // The verdict message's buttons. Next is a plain fresh serve
    // (the same as /read). Push Me is the voice path's OWN push:
    // a voice-proven passage already carries a reading_feedback
    // row (kind 'read'), so the fit: callbacks' per-passage
    // dedupe would swallow a fit:'up' tap whole — vpush dedupes
    // on its own via flag instead, one push per passage, then
    // applies the same 'up' transition and serves at the new
    // step, exactly like the fit path.
    const handleVoiceNext = async (cb: Record<string, unknown>) => {
      const cbId = String(cb.id ?? '')
      const from = (cb.from ?? {}) as Record<string, unknown>
      const message = (cb.message ?? {}) as Record<string, unknown>
      const chat = (message.chat ?? {}) as Record<string, unknown>
      const chatId = Number(chat.id)
      const answer = (text: string) =>
        tg(botToken, 'answerCallbackQuery', { callback_query_id: cbId, text })
      const link = Number.isFinite(chatId) ? await linkByChat(chatId) : null
      if (!link || Number(from.id) !== chatId) {
        await answer(bt('en', 'common.notLinkedToast'))
        return
      }
      await answer('')
      await handleRead(chatId, { lang: await langForUser(link.user_id), interactive: true })
    }

    const handleVoicePush = async (cb: Record<string, unknown>) => {
      const cbId = String(cb.id ?? '')
      const from = (cb.from ?? {}) as Record<string, unknown>
      const message = (cb.message ?? {}) as Record<string, unknown>
      const chat = (message.chat ?? {}) as Record<string, unknown>
      const chatId = Number(chat.id)
      const passageId = String(cb.data ?? '').slice('vpush:'.length)
      const answer = (text: string) =>
        tg(botToken, 'answerCallbackQuery', { callback_query_id: cbId, text })
      const link = Number.isFinite(chatId) ? await linkByChat(chatId) : null
      if (!link || Number(from.id) !== chatId) {
        await answer(bt('en', 'common.notLinkedToast'))
        return
      }
      const lang = await langForUser(link.user_id)
      const { data: priorRows } = await supabaseAdmin
        .from('metrics_events')
        .select('payload')
        .eq('user_id', link.user_id)
        .eq('type', 'reading_feedback')
        .order('created_at', { ascending: false })
        .limit(100)
      const priors = (priorRows || []).map((r) => r.payload as Record<string, unknown>)
      if (priors.some((p) => p && p.passageId === passageId && p.via === 'voicepush')) {
        await answer(bt(lang, 'feedback.alreadyNoted'))
        return
      }
      const paceRow = await loadState(link.user_id)
      const paceState = (paceRow?.state ?? {}) as Record<string, unknown>
      const { pace } = knownFor(paceState, declaredOf(link))
      const comfyTarget = pace === 'foundations' ? FOUNDATIONS_COMFY_TARGET : undefined
      const after = applyFeedback(
        {
          fit_step: link.fit_step ?? 0,
          last_good_step: link.last_good_step ?? 0,
          comfy_streak: link.comfy_streak ?? 0,
        },
        'up',
        comfyTarget,
      )
      const { error } = await supabaseAdmin
        .from('telegram_links')
        .update({
          fit_step: after.fit_step,
          last_good_step: after.last_good_step,
          comfy_streak: after.comfy_streak,
        })
        .eq('user_id', link.user_id)
      if (error) {
        await answer(bt(lang, 'common.saveFailedToast'))
        return
      }
      await logEvent(link.user_id, 'reading_feedback', {
        kind: 'up',
        passageId,
        via: 'voicepush',
        fitStepAfter: after.fit_step,
      })
      if (after.effect === 'max') {
        await answer(bt(lang, 'feedback.pushMax'))
        return
      }
      await answer(bt(lang, 'feedback.pushing'))
      await handleRead(chatId, { lang, interactive: true })
    }

    // ---------- mine callback ----------
    const handleMine = async (cb: Record<string, unknown>) => {
      const cbId = String(cb.id ?? '')
      const from = (cb.from ?? {}) as Record<string, unknown>
      const message = (cb.message ?? {}) as Record<string, unknown>
      const chat = (message.chat ?? {}) as Record<string, unknown>
      const chatId = Number(chat.id)
      const data = String(cb.data ?? '')
      const passageId = data.slice('mine:'.length)

      const answer = (text: string) =>
        tg(botToken, 'answerCallbackQuery', { callback_query_id: cbId, text })

      // Verify who the tap came from (bot-surface rule): the tap must
      // be in the linked private chat, from the person who owns it.
      const link = Number.isFinite(chatId) ? await linkByChat(chatId) : null
      if (!link || Number(from.id) !== chatId) {
        await answer(bt('en', 'common.notLinkedToast'))
        return
      }
      // Resolved once for this tap (amendment #11); every toast
      // and follow-up below speaks it.
      const lang = await langForUser(link.user_id)

      const { data: passage } = await supabaseAdmin
        .from('reading_passages')
        .select('id, band, topic, text, tokens, new_word_candidates')
        .eq('id', passageId)
        .maybeSingle()
      if (!passage) {
        await answer(bt(lang, 'mine.passageGone'))
        return
      }

      const row = await loadState(link.user_id)
      if (!row?.state) {
        // Conservative by design: never fabricate a learner document.
        // The copy names the one action (open Yonde signed in), so
        // the reply carries that exact door (integration audit).
        await answer(bt(lang, 'mine.nothingSyncedToast'))
        await sendMessage(botToken, chatId, bt(lang, 'mine.nothingSynced'), { reply_markup: appKeyboard(lang) })
        return
      }
      const state = row.state as Record<string, unknown>
      const queue = Array.isArray(state.queue) ? [...(state.queue as Record<string, unknown>[])] : []
      // The SAME calibrated known set as /read (Doc 16 §5): a candidate
      // is mined only when it is genuinely new to this learner — not
      // queued, and not credited below their resolved band (diagnosis
      // or declared, amendment #3).
      const { known } = knownFor(state, declaredOf(link))
      // Mine works from the same capped, level-ordered candidate list
      // a starter send bolds (Doc 16 §5 amendment #2): stored lists
      // are builder-capped at 12 today, so for fitted passages the
      // set is unchanged — the cap is the standing guarantee that no
      // Mine, first or otherwise, adds more than 12 words at a tap.
      const candidates = capCandidates(withCandidateLevels(passage as Record<string, unknown>))
      const toMine = candidates.filter((c) => c.word && !known.has(c.h || c.word))

      // Read-modify-write on the learner_state document, mirroring the
      // client's upsert shape (stateSync.js). RACE LIMITATION, stated
      // plainly: a client push landing between this read and write can
      // be overwritten — but the client's merge (stateMerge.js) unions
      // the queue on its next pull/push, and ids dedupe by the shared
      // queueItemId hash, so mined words are re-adopted, never lost
      // permanently and never duplicated.
      const now = new Date()
      const seenIds = new Set(queue.map((i) => i.id))
      let added = 0
      const minedWords: string[] = []
      for (const c of toMine) {
        // The queue front is the HEADWORD (dictionary form): it dedupes
        // against the same word added in the app under its dictionary
        // form via the shared queueItemId hash, and it is the form
        // FSRS should teach — the passage surface stays in the note.
        const front = c.h || c.word
        const id = queueItemId('reader', front)
        if (seenIds.has(id)) continue
        seenIds.add(id)
        minedWords.push(front)
        queue.push({
          id,
          front,
          back: c.meaning || '',
          reading: c.reading || '',
          note: bt(lang, 'mine.cardNote', { sentence: sentenceWith(String(passage.text), c.word) }),
          source: 'reader',
          level: String(passage.band),
          createdAt: now.toISOString(),
          fsrs: freshCardState(now),
        })
        added++
      }

      if (added > 0) {
        const { error } = await supabaseAdmin
          .from('learner_state')
          .upsert(
            { user_id: link.user_id, state: { ...state, queue }, updated_at: now.toISOString() },
            { onConflict: 'user_id' },
          )
        if (error) {
          console.error('reader-bot: learner_state write-back failed')
          await answer(bt(lang, 'mine.failedToast'))
          return
        }
        await logEvent(link.user_id, 'word_mined', {
          passageId: String(passage.id),
          count: added,
          words: minedWords,
        })
      }

      await answer(
        added > 0
          ? bt(lang, added === 1 ? 'mine.toastOne' : 'mine.toastMany', { count: added })
          : bt(lang, 'mine.toastNone'),
      )
      // The confirmation is a terminal reply: it ends with the
      // one continuation (next passage first, app door last).
      await sendMessage(
        botToken,
        chatId,
        added > 0
          ? bt(lang, added === 1 ? 'mine.addedOne' : 'mine.addedMany', { count: added })
          : bt(lang, 'mine.nothingNew'),
        { reply_markup: continuationKeyboard(lang) },
      )
    }

    // ---------- level callback (the one-tap declared level) ----------
    const handleLevel = async (cb: Record<string, unknown>) => {
      const cbId = String(cb.id ?? '')
      const from = (cb.from ?? {}) as Record<string, unknown>
      const message = (cb.message ?? {}) as Record<string, unknown>
      const chat = (message.chat ?? {}) as Record<string, unknown>
      const chatId = Number(chat.id)
      const choice = String(cb.data ?? '').slice('level:'.length)

      const answer = (text: string) =>
        tg(botToken, 'answerCallbackQuery', { callback_query_id: cbId, text })

      // The SAME ownership verification as the Mine callback: the
      // tap must be in the linked private chat, from its owner —
      // a level declaration writes learner state, so it is held to
      // exactly the same standard.
      const link = Number.isFinite(chatId) ? await linkByChat(chatId) : null
      if (!link || Number(from.id) !== chatId) {
        await answer(bt('en', 'common.notLinkedToast'))
        return
      }
      const lang = await langForUser(link.user_id)

      if (choice === 'none') {
        // 'Not sure' is a complete answer: no declaration is stored,
        // and the passage arrives via the starter track.
        await answer(bt(lang, 'level.noneToast'))
        await handleRead(chatId, { fromLevelTap: true, forceStarter: true, lang })
        return
      }
      // 'N7' is a real answer too (amendment #7): the learners' own
      // joke band — below N5, the lowest real level. It is stored
      // RAW, exactly as tapped; resolveBand is the one place that
      // normalizes it (to N5, with the joke remembered).
      if (choice !== 'N7' && !(BANDS as string[]).includes(choice)) {
        await answer('')
        return
      }

      // One-shot over a checkup (owner, 2026-12-24): "changing
      // it is to get something of higher or lower level once;
      // immediately after, the tested materials." When a
      // diagnosis exists, the tap buys the serve below and
      // leaves NO standing trace: no declared_band on the
      // row, no declaredLevel in the state document. The
      // tested level stays the only standing signal a
      // diagnosed learner has, in every store and every
      // code path. Without a diagnosis the tap IS the
      // standing starting level and is recorded exactly as
      // amendment #7 designed.
      const declRow = await loadState(link.user_id)
      const declState = (declRow?.state ?? {}) as Record<string, unknown>
      const hasDiagnosis = typeof (declState.diagnosis as Record<string, unknown> | undefined)?.jlptEstimate === 'string'
      const declaredAtIso = new Date().toISOString()
      if (!hasDiagnosis) {
        const { error } = await supabaseAdmin
          .from('telegram_links')
          .update({ declared_band: choice, declared_at: declaredAtIso })
          .eq('user_id', link.user_id)
        if (error) {
          console.error('reader-bot: declared band write failed')
          await answer(bt(lang, 'common.saveFailedToast'))
          return
        }
        // The shared declaration contract (amendment #7): mirror the
        // declaration into learner_state.state.declaredLevel — the
        // same { band, at } shape the app writes — so resolveBand's
        // timestamp precedence sees this tap from both surfaces.
        // Conservative write-back in handleMine's pattern: only when
        // a state row already exists (never fabricate one), and
        // best-effort — the telegram_links write above is the record.
        if (declRow?.state) {
          const nextState = {
            ...(declRow.state as Record<string, unknown>),
            declaredLevel: { band: choice, at: declaredAtIso },
          }
          const { error: declError } = await supabaseAdmin
            .from('learner_state')
            .upsert(
              { user_id: link.user_id, state: nextState, updated_at: new Date().toISOString() },
              { onConflict: 'user_id' },
            )
          if (declError) console.error('reader-bot: declaredLevel mirror write failed')
        }
      }
      // The metric carries the RAW value, N7 included.
      await logEvent(link.user_id, 'level_declared', { band: choice })
      if (choice === 'N7') {
        await answer(bt(lang, 'level.n7Toast'))
        await sendMessage(botToken, chatId, bt(lang, 'n7.jokeReply'))
        // The gentlest start, served like Not sure: the starter
        // track, immediately. Foundations pace (derived in
        // knownFor) governs everything after this first serve.
        await handleRead(chatId, {
          fromLevelTap: true,
          forceStarter: true,
          serveTap: 'N7',
          lang,
        })
        return
      }
      await answer(bt(lang, 'level.bandToast', { band: choice }))
      // Serve immediately through the normal /read flow: the tap
      // should feel like the passage just arrives. If nothing fits
      // even with the declared credit, the normal nothing-fits copy
      // follows — the declaration is saved either way.
      await handleRead(chatId, { fromLevelTap: true, serveTap: choice, lang })
    }

    // ---------- feedback callback (adaptive fit, amendment #4) ----------
    const handleFeedback = async (cb: Record<string, unknown>) => {
      const cbId = String(cb.id ?? '')
      const from = (cb.from ?? {}) as Record<string, unknown>
      const message = (cb.message ?? {}) as Record<string, unknown>
      const chat = (message.chat ?? {}) as Record<string, unknown>
      const chatId = Number(chat.id)
      const parsed = parseFitCallback(String(cb.data ?? ''))

      const answer = (text: string) =>
        tg(botToken, 'answerCallbackQuery', { callback_query_id: cbId, text })

      if (!parsed) {
        await answer('')
        return
      }
      const { kind, passageId } = parsed

      // The SAME ownership verification as Mine and level: the tap
      // must be in the linked private chat, from its owner — a
      // feedback tap moves the learner's fit state, so it is held
      // to exactly the same standard.
      const link = Number.isFinite(chatId) ? await linkByChat(chatId) : null
      if (!link || Number(from.id) !== chatId) {
        await answer(bt('en', 'common.notLinkedToast'))
        return
      }

      // Foundations pace (amendment #7): an N7 declarer's ratchet
      // needs double the proof — the pace is derived from the same
      // resolveBand choke point as everything else. The state row
      // loaded here for the pace ALSO resolves this tap's language
      // (amendment #11): one read, both answers.
      const paceRow = await loadState(link.user_id)
      const paceState = (paceRow?.state ?? {}) as Record<string, unknown>
      const lang = languageFromState(paceState)
      const { pace } = knownFor(paceState, declaredOf(link))
      const comfyTarget = pace === 'foundations' ? FOUNDATIONS_COMFY_TARGET : undefined

      // One feedback tap per passage is enough: the first tap for a
      // passage id counts, later ones are acknowledged and dropped.
      // The dedupe source is the reading_feedback events themselves
      // (the same metrics-lookup pattern as the 14-day exclusion).
      const { data: priorRows } = await supabaseAdmin
        .from('metrics_events')
        .select('payload')
        .eq('user_id', link.user_id)
        .eq('type', 'reading_feedback')
        .order('created_at', { ascending: false })
        .limit(100)
      const priorPayloads = (priorRows || []).map((r) => r.payload as Record<string, unknown>)
      if (hasFeedbackFor(priorPayloads, passageId)) {
        await answer(bt(lang, 'feedback.alreadyNoted'))
        return
      }

      const after = applyFeedback(
        {
          fit_step: link.fit_step ?? 0,
          last_good_step: link.last_good_step ?? 0,
          comfy_streak: link.comfy_streak ?? 0,
        },
        kind,
        comfyTarget,
      )
      const { error } = await supabaseAdmin
        .from('telegram_links')
        .update({
          fit_step: after.fit_step,
          last_good_step: after.last_good_step,
          comfy_streak: after.comfy_streak,
        })
        .eq('user_id', link.user_id)
      if (error) {
        console.error('reader-bot: fit state write failed')
        await answer(bt(lang, 'common.saveFailedToast'))
        return
      }
      await logEvent(link.user_id, 'reading_feedback', {
        kind,
        passageId,
        fitStepAfter: after.fit_step,
      })

      if (kind === 'read') {
        await answer(bt(lang, 'feedback.logged'))
        if (after.effect === 'trial_up') {
          // The ratchet just fired: the step was proven comfortable
          // AND the fit trials up one. Hori says so out loud — a
          // silent difficulty jump would read as the bot drifting,
          // and the way back is named in the same breath. The count
          // word follows the pace that was actually applied.
          await sendMessage(botToken, chatId, botTrialUpCopy(lang, comfyTarget), { reply_markup: continuationKeyboard(lang) })
        }
      } else if (kind === 'up') {
        await answer(after.effect === 'max' ? bt(lang, 'feedback.pushMax') : bt(lang, 'feedback.pushing'))
        // CONTINUATION (2026-11-06 late): a push is a request for
        // the harder passage, not for a promise of one — serve it
        // now, at the step just written. At 'max' nothing moved, so
        // there is nothing new to serve: the toast alone is honest.
        if (after.effect !== 'max') {
          await handleRead(chatId, { lang })
        }
      } else if (kind === 'hard') {
        await answer(bt(lang, 'feedback.stepBack'))
        // THE OVERSHOOT PROTOCOL (Doc 16 §5 amendment #4): the step
        // has already returned to last_good_step above — the
        // previous known level, never a crash below it. What the
        // learner SEES is the protocol, in order: Hori apologizes,
        // EXPLAINS WHAT WAS SENT (this passage's new words for this
        // learner — word — reading — meaning, capped at 12), and
        // closes by naming where the fit now stands and how it
        // hardens again: gradually.
        const { data: passage } = await supabaseAdmin
          .from('reading_passages')
          .select('id, band, topic, text, tokens, new_word_candidates')
          .eq('id', passageId)
          .maybeSingle()
        // The explanation block, three tiers (v2, 2026-11-06 late):
        //   1. the passage's unknown candidates for this learner
        //      (the amendment-#4 behaviour);
        //   2. when that list is EMPTY — the live-test case: the
        //      passage's difficulty was register (keigo), invisible
        //      to the word gate, so its candidate list carried
        //      nothing to explain — fall back to the words the
        //      learner has not personally MET: passage content
        //      tokens whose headword is not among their QUEUE
        //      fronts. The deck credit is deliberately ignored
        //      here: credit is an assumption (graded-reader
        //      convention); the queue is fact (words they actually
        //      mined, drilled, met). Hardest first, cap 12;
        //   3. when even that is empty — every content word has
        //      crossed their queue and it was STILL too hard — the
        //      original honest line: the difficulty was register,
        //      not vocabulary, and no word list can show it.
        let explainBlock = bt(lang, 'feedback.explainFallback')
        if (passage) {
          const stateRow = await loadState(link.user_id)
          const fbState = (stateRow?.state ?? {}) as Record<string, unknown>
          const { known, queue } = knownFor(fbState, declaredOf(link))
          const lineFor = (word: string, reading?: string, meaning?: string) => {
            const bits = [esc(word)]
            if (reading && reading !== word) bits.push(esc(reading))
            if (meaning) bits.push(esc(meaning))
            return bits.join(' — ')
          }
          const unknownCands = withCandidateLevels(passage as Record<string, unknown>)
            .filter((c) => c.word && !known.has(c.h || c.word))
          if (unknownCands.length > 0) {
            const wordLines = capCandidates(unknownCands).map((c) => lineFor(c.word, c.reading, c.meaning))
            explainBlock = bt(lang, 'feedback.explainCandidates', { lines: wordLines.join('\n') })
          } else {
            const queueSet = buildKnownSet(queue)
            const unmetHeads = unknownContentHeadwords(passage.tokens, queueSet)
            const deck = DECK_LEVELS as Record<string, string>
            const gloss = DECK_GLOSS as Record<string, { reading: string; meaning: string }>
            const toks = Array.isArray(passage.tokens) ? passage.tokens : []
            const items = unmetHeads.map((head, i) => {
              const tok = toks.find((t) => {
                const tt = t as { s?: string; h?: string; l?: string | null }
                return tt && (tt.h || tt.s) === head
              }) as { s?: string; h?: string; l?: string | null } | undefined
              const level = tok?.l ?? deck[head] ?? null
              return {
                word: tok?.s ?? head,
                reading: gloss[head]?.reading ?? '',
                meaning: gloss[head]?.meaning ?? '',
                // Hardest first: deck rank descending; a word with
                // no resolvable level sorts after the levelled ones
                // (likely a name or a fragment the deck never
                // carried — real deck-hard words lead the list).
                rank: level ? bandRank(level) : 0,
                i,
              }
            })
            items.sort((a, b) => (b.rank - a.rank) || (a.i - b.i))
            const top = items.slice(0, 12)
            if (top.length > 0) {
              const wordLines = top.map((it) => lineFor(it.word, it.reading, it.meaning))
              explainBlock = bt(lang, 'feedback.explainUnmet', { lines: wordLines.join('\n') })
            }
          }
        }
        const parts = [
          bt(lang, 'feedback.apology'),
          explainBlock,
          bt(lang, 'feedback.closing'),
        ]
        await sendMessage(botToken, chatId, parts.join('\n\n'))
        // CONTINUATION (2026-11-06 late): the gracious return must
        // DELIVER, not promise. The live test's silence after the
        // apology is the bug this line fixes: the next passage —
        // fitted at the stepped-back state just written — arrives
        // now, as this tap's own answer. If nothing can be served,
        // handleRead's own copy says so: never silence.
        await handleRead(chatId, { lang })
      }
    }

    // ---------- voice in: the read-aloud proof (R2) ----------
    // A voice note from a linked learner is a READ, performed out
    // loud — the receipt the feedback taps cannot be (Doc 16, 2026-
    // 11-06 late). Two proofs, one effect:
    // · SCORED (amendment #6, when READER_STT_API_KEY is set): the
    //   audio is downloaded via getFile and transcribed by Groq's
    //   Whisper (tryTranscribeAndScore below); the transcript is
    //   scored in code (score.ts) and the attempt logs
    //   shadow_attempted { passageId, score, method:
    //   'groq-whisper' }. At/above READ_ALOUD_PASS_SCORE the read
    //   counts, and the reply carries the honest reading-match
    //   line plus Nao's one fix when a new word was skipped.
    // · DURATION (v1, the fallback): Telegram puts the duration in
    //   the update and the audio is never downloaded; a duration
    //   inside voiceReadWindow's plausible window counts the same
    //   way and logs shadow_attempted { passageId, durationSec,
    //   expectedSec, plausible }.
    // Both count through the SAME applyFeedback transition and the
    // SAME hasFeedbackFor dedupe as the Read It ✓ tap (shared via
    // applyVoiceReadEffect) — a passage is proven once, by voice
    // or by tap, never twice. The scored path is authoritative
    // when it produces a score; ANY transcription failure falls
    // back to the duration proof, and without the key the handler
    // behaves byte-for-byte as v1 did.
    // The comfy-read effect of a PROVEN voice read — shared by the
    // duration proof (v1) and the Groq-scored proof (amendment #6):
    // dedupe against reading_feedback (a passage is proven once,
    // by voice or by tap, never twice), apply the same
    // applyFeedback 'read' transition the Read It ✓ tap uses, and
    // write the resulting fit state back to the link row. Returns
    // { trialUp, target }: whether the ratchet trialled the learner
    // up a step (callers say so out loud when it fires, with the
    // count word for the pace that was actually applied).
    const applyVoiceReadEffect = async (
      link: { user_id: string; fit_step?: number | null; last_good_step?: number | null; comfy_streak?: number | null; declared_band?: string | null; declared_at?: string | null },
      passageId: string,
      via: string,
    ): Promise<{ trialUp: boolean; target?: number }> => {
      const { data: priorRows } = await supabaseAdmin
        .from('metrics_events')
        .select('payload')
        .eq('user_id', link.user_id)
        .eq('type', 'reading_feedback')
        .order('created_at', { ascending: false })
        .limit(100)
      const priorPayloads = (priorRows || []).map((r) => r.payload as Record<string, unknown>)
      if (hasFeedbackFor(priorPayloads, passageId)) return { trialUp: false }
      // Foundations pace applies here exactly as on the tap path:
      // double the proof before the ratchet dares a step up.
      const voiceStateRow = await loadState(link.user_id)
      const voiceState = (voiceStateRow?.state ?? {}) as Record<string, unknown>
      const { pace: voicePace } = knownFor(voiceState, declaredOf(link))
      const voiceTarget = voicePace === 'foundations' ? FOUNDATIONS_COMFY_TARGET : undefined
      const after = applyFeedback(
        {
          fit_step: link.fit_step ?? 0,
          last_good_step: link.last_good_step ?? 0,
          comfy_streak: link.comfy_streak ?? 0,
        },
        'read',
        voiceTarget,
      )
      const { error } = await supabaseAdmin
        .from('telegram_links')
        .update({
          fit_step: after.fit_step,
          last_good_step: after.last_good_step,
          comfy_streak: after.comfy_streak,
        })
        .eq('user_id', link.user_id)
      if (error) {
        console.error('reader-bot: voice-read fit state write failed')
        return { trialUp: false }
      }
      await logEvent(link.user_id, 'reading_feedback', {
        kind: 'read',
        passageId,
        fitStepAfter: after.fit_step,
        via,
      })
      return { trialUp: after.effect === 'trial_up', target: voiceTarget ?? 3 }
    }

    // ---------- voice in: Groq transcription (amendment #6) ----------
    // When READER_STT_API_KEY is set, the learner's voice note is
    // downloaded from Telegram and transcribed by Groq's
    // OpenAI-compatible endpoint (whisper-large-v3-turbo; the free
    // tier's 28,800 audio-seconds/day dwarfs a Reader's ~20-second
    // notes). The transcript is scored HERE, in code (score.ts) —
    // the AI is a sense; the verdict is spine, like every Reader
    // judgement. Returns the transcript or null on ANY failure —
    // no key, no file, HTTP error, timeout, empty transcript — and
    // null always means the caller runs the v1 duration proof
    // instead (unless a repair is mid-ladder: see handleVoiceNote).
    // The transcript itself is never logged or stored; only the
    // score and the one missed word leave this function.
    const GROQ_TRANSCRIBE_URL = 'https://api.groq.com/openai/v1/audio/transcriptions'
    const transcribeVoiceNote = async (
      voice: Record<string, unknown>,
    ): Promise<string | null> => {
      const key = Deno.env.get('READER_STT_API_KEY') ?? ''
      if (!key) return null
      const fileId = typeof voice.file_id === 'string' ? voice.file_id : ''
      if (!fileId) return null
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 45000)
      try {
        // Telegram hands out a file path, then serves the bytes.
        const info = await tg(botToken, 'getFile', { file_id: fileId })
        const filePath = info?.result?.file_path
        if (!info?.ok || typeof filePath !== 'string' || !filePath) return null
        const fileRes = await fetch(`https://api.telegram.org/file/bot${botToken}/${filePath}`, { signal: ctrl.signal })
        if (!fileRes.ok) return null
        const audio = await fileRes.arrayBuffer()
        if (!audio.byteLength || audio.byteLength > 10 * 1024 * 1024) return null

        const form = new FormData()
        form.append('file', new Blob([audio], { type: 'audio/ogg' }), 'voice.ogg')
        form.append('model', 'whisper-large-v3-turbo')
        form.append('language', 'ja')
        form.append('response_format', 'json')
        const res = await fetch(GROQ_TRANSCRIBE_URL, {
          method: 'POST',
          signal: ctrl.signal,
          headers: { 'Authorization': `Bearer ${key}` },
          body: form,
        })
        if (!res.ok) {
          console.error(`reader-bot: groq transcription HTTP ${res.status}`)
          return null
        }
        const data = await res.json().catch(() => null)
        const transcript = typeof data?.text === 'string' ? data.text.trim() : ''
        // An empty transcript proves nothing either way (silence,
        // or a hallucination guard tripping) — fall back to the
        // duration proof rather than scoring a phantom read.
        if (!transcript) return null
        return transcript
      } catch {
        return null
      } finally {
        clearTimeout(timer)
      }
    }

    // Score a transcript against a TARGET text — the whole passage
    // for a full read, or one chunk (a sentence, a half) inside
    // the repair ladder (amendment #34). The target is the whole
    // law of the ladder: a chunk is graded against its chunk,
    // never against the passage it came from. Nao's one fix runs
    // over THIS learner's new words for the passage — the same
    // list /read bolded: the passage's candidates minus the
    // learner's known set, in passage order — scoped to the words
    // the target actually holds, so the fix she names inside a
    // chunk is a word of that chunk. Returns the score, the one
    // missed candidate (or null), and the full new-word list (the
    // ladder's missed-sentence maths runs over it).
    const scoreAgainstTarget = async (
      link: { user_id: string; declared_band?: string | null; declared_at?: string | null },
      passage: Record<string, unknown>,
      transcript: string,
      targetText: string,
    ): Promise<{ score: number; missed: Record<string, unknown> | null; newWords: Record<string, unknown>[] }> => {
      const { score } = scoreReadAloud(targetText, transcript)
      const stateRow = await loadState(link.user_id)
      const sttState = (stateRow?.state ?? {}) as Record<string, unknown>
      const { known } = knownFor(sttState, declaredOf(link))
      const newWords = withCandidateLevels(passage).filter((c) => c.word && !known.has(c.h || c.word)) as unknown as Record<string, unknown>[]
      const missed = firstMissedCandidate(candidatesInText(newWords, targetText), transcript) as unknown as Record<string, unknown> | null
      return { score, missed, newWords }
    }

    // ---------- the repair ladder state (amendment #34) ----------
    // When a scored read misses, the repair progresses across
    // voice notes, so it persists: state.readerRepair inside the
    // learner_state document, written with the same
    // read-modify-write the Mine handler uses. Shape:
    // { passageId, stage, sentences, queue, total } — stage
    // 'sentences' serves sentences[queue[0]], 'half1' / 'half2'
    // serve the passage's halves (passageHalves over the same
    // text), 'full' serves the whole passage; total is the
    // queue's starting length, for the progress line. A state
    // whose passageId is not the learner's current passage is
    // inert — serving a new passage leaves it behind, and the
    // next scored read of anything else starts from the top.
    type RepairState = { passageId: string; stage: string; sentences: string[]; queue: number[]; total: number }
    const loadRepair = async (userId: string): Promise<RepairState | null> => {
      const row = await loadState(userId)
      const st = (row?.state ?? {}) as Record<string, unknown>
      const r = st.readerRepair as RepairState | undefined
      if (!r || typeof r.passageId !== 'string' || !Array.isArray(r.sentences) || !Array.isArray(r.queue)) return null
      return r
    }
    const saveRepair = async (userId: string, repair: RepairState | null) => {
      const row = await loadState(userId)
      const st = (row?.state ?? {}) as Record<string, unknown>
      const next = { ...st }
      if (repair) next.readerRepair = repair
      else delete next.readerRepair
      const { error } = await supabaseAdmin
        .from('learner_state')
        .upsert({ user_id: userId, state: next, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
      if (error) console.error('reader-bot: repair state write failed')
    }

    // ---------- Heard Words: ambient listening sessions (Doc 22) ----------
    // A Telegram bot has no ambient microphone: it can only receive
    // what the learner deliberately records and sends. That platform
    // limit is the consent mechanism. Inside an open session a voice
    // note is a listening stretch: it is transcribed, matched
    // against the dictionary ONLY (ambient.ts — the output cannot
    // hold a name, a figure or a sentence), counted, and then the
    // recording is DELETED from the chat and the transcript dropped.
    // Processed or not, nothing but word counts survives the call.
    // Day boundaries are Asia/Tokyo in v1 (the cohort is Japan-based).
    const ambientDay = (d = new Date()) =>
      new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)

    const ambientSessionByChat = async (chatId: number) => {
      const { data } = await supabaseAdmin
        .from('ambient_sessions')
        .select('chat_id, user_id, card_message_id, day')
        .eq('chat_id', chatId)
        .maybeSingle()
      return data as { chat_id: number; user_id: string; card_message_id: number | null; day: string } | null
    }

    const heardRowsFor = async (userId: string, day: string) => {
      const { data } = await supabaseAdmin
        .from('heard_words')
        .select('item, kind, count')
        .eq('user_id', userId)
        .eq('day', day)
      return (data ?? []) as { item: string; kind: string; count: number }[]
    }

    // The living card: title, the contract in one breath, the
    // sticking list with the floor applied (Doc 22 law 4 — below-
    // floor words appear only as a NUMBER, never by name), and the
    // ◆ legend. ◆ marks words outside the learner's known set.
    const ambientCardText = async (
      userId: string,
      lang: BotLang,
      link: { user_id: string; declared_band?: string | null; declared_at?: string | null } | null,
    ) => {
      const day = ambientDay()
      const rows = await heardRowsFor(userId, day)
      const s = summariseHeard(rows)
      const row = await loadState(userId)
      const state = (row?.state ?? {}) as Record<string, unknown>
      const { known } = knownFor(state, declaredOf(link))
      // The card proves it is alive: stretches heard today and
      // when the last one landed (ambient_chunk events are the
      // only trace — counts and times, never content).
      let statsLine: string | null = null
      try {
        const dayStart = Date.parse(`${day}T00:00:00+09:00`)
        const { data: chunks } = await supabaseAdmin
          .from('metrics_events')
          .select('created_at')
          .eq('user_id', userId)
          .eq('type', 'ambient_chunk')
          .gte('created_at', new Date(dayStart).toISOString())
          .lt('created_at', new Date(dayStart + 86400000).toISOString())
          .order('created_at', { ascending: false })
        if (chunks && chunks.length > 0) {
          const last = new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit',
          }).format(new Date(String((chunks[0] as { created_at: string }).created_at)))
          statsLine = bt(lang, 'ambient.cardStats', { n: chunks.length, time: last })
        }
      } catch { /* the stats line is decoration; the card never fails for it */ }
      // Display law (2026-11-09, the first user: "make the
      // recording very visible"): the STATE is the first line,
      // bold — an open session must be unmissable, not implied
      // by a card somewhere up the chat.
      const lines: string[] = [
        `<b>${bt(lang, 'ambient.cardLive')}</b>`,
        bt(lang, 'ambient.cardTitle', { date: day }),
        bt(lang, 'ambient.cardContract'),
        bt(lang, 'ambient.cardLegend'),
        '',
      ]
      if (statsLine) lines.splice(2, 0, statsLine)
      const words = s.sticking.filter((r) => r.kind === 'word').slice(0, 15)
      const exprs = s.sticking.filter((r) => r.kind === 'expr').slice(0, 8)
      if (words.length === 0 && exprs.length === 0) {
        lines.push(bt(lang, 'ambient.cardNoneYet'))
      }
      if (words.length > 0) {
        lines.push(bt(lang, 'ambient.cardSticking', { floor: HEARD_FLOOR }))
        // Words carry their reading — hearing a word and later
        // meeting its kanji is the moment this feature exists for.
        const dict = await loadHeardDict()
        for (const r of words) {
          const reading = heardReading(dict, r.item)
          const shown = reading && reading !== r.item ? `${r.item}（${reading}）` : r.item
          lines.push(`${known.has(r.item) ? '·' : '◆'} ${esc(shown)} ×${r.count}`)
        }
      }
      if (exprs.length > 0) {
        lines.push('', bt(lang, 'ambient.cardExprHead'))
        for (const r of exprs) lines.push(`◆ ${esc(r.item)} ×${r.count}`)
      }
      if (s.onceWords > 0) lines.push('', bt(lang, 'ambient.cardOnce', { n: s.onceWords }))
      lines.push('', bt(lang, 'ambient.sessionNote'))
      return lines.join('\n')
    }

    const refreshAmbientCard = async (
      chatId: number,
      session: { user_id: string; card_message_id: number | null },
      link: { user_id: string; declared_band?: string | null; declared_at?: string | null } | null,
      lang: BotLang,
    ) => {
      const text = await ambientCardText(session.user_id, lang, link)
      // Visibility law (2026-11-09): the card is REPOSTED as the
      // newest message on every refresh and pinned — an edited
      // card stays wherever it was first posted, invisible after
      // an hour of chat; a fresh card at the bottom + the pin at
      // the top means the listening state is the first and last
      // thing the learner sees in this chat. The old card is
      // deleted, so the chat never accumulates cards. Every step
      // is best-effort: if the repost fails, fall back to editing
      // the old card in place.
      const sent = await sendMessage(botToken, chatId, text)
      const mid = (sent?.result as Record<string, unknown> | undefined)?.message_id
      if (typeof mid === 'number') {
        if (session.card_message_id && session.card_message_id !== mid) {
          await tg(botToken, 'deleteMessage', { chat_id: chatId, message_id: session.card_message_id })
        }
        await supabaseAdmin.from('ambient_sessions').update({ card_message_id: mid }).eq('chat_id', chatId)
        await tg(botToken, 'pinChatMessage', { chat_id: chatId, message_id: mid, disable_notification: true })
        return
      }
      if (session.card_message_id) {
        await tg(botToken, 'editMessageText', {
          chat_id: chatId, message_id: session.card_message_id, text, parse_mode: 'HTML',
        })
      }
    }

    // Transcription for a listening stretch — the same Groq lane as
    // the read-aloud proof (amendment #6), with a longer leash:
    // stretches run minutes, not seconds. Returns the transcript or
    // null on ANY failure; the caller deletes the recording either
    // way and the transcript never leaves this invocation.
    // One Groq transcription of raw audio bytes — shared by the
    // Telegram stretch path (bytes downloaded from Telegram) and
    // the web automatic path (bytes posted by the app). Returns
    // the transcript or null on ANY failure; the caller drops the
    // audio either way and the transcript never leaves the
    // invocation that asked for it.
    // Transcription with its failure reason attached: a chunk
    // receipt that only says ok:false cannot tell a rate limit
    // from an undecodable file from a network death (the three
    // presented identically during the 2026-11-09 session
    // diagnosis). Kinds: 'no-key' | 'http-<status>' | 'empty'
    // (service answered, no speech) | 'fetch' (threw/aborted).
    const groqTranscribeDetailed = async (audio: ArrayBuffer, mime: string): Promise<{ transcript: string | null; error: string | null }> => {
      const key = Deno.env.get('READER_STT_API_KEY') ?? ''
      if (!key) return { transcript: null, error: 'no-key' }
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 120000)
      try {
        const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : mime.includes('wav') ? 'wav' : 'webm'
        const form = new FormData()
        form.append('file', new Blob([audio], { type: mime }), `chunk.${ext}`)
        form.append('model', 'whisper-large-v3-turbo')
        form.append('language', 'ja')
        form.append('response_format', 'json')
        const res = await fetch(GROQ_TRANSCRIBE_URL, {
          method: 'POST',
          signal: ctrl.signal,
          headers: { 'Authorization': `Bearer ${key}` },
          body: form,
        })
        if (!res.ok) {
          console.error(`reader-bot: groq transcription HTTP ${res.status}`)
          return { transcript: null, error: `http-${res.status}` }
        }
        const data = await res.json().catch(() => null)
        const transcript = typeof data?.text === 'string' ? data.text.trim() : ''
        return transcript ? { transcript, error: null } : { transcript: null, error: 'empty' }
      } catch {
        return { transcript: null, error: 'fetch' }
      } finally {
        clearTimeout(timer)
      }
    }
    const groqTranscribeBytes = async (audio: ArrayBuffer, mime: string): Promise<string | null> =>
      (await groqTranscribeDetailed(audio, mime)).transcript

    const tryTranscribeAmbient = async (voice: Record<string, unknown>): Promise<string | null> => {
      const key = Deno.env.get('READER_STT_API_KEY') ?? ''
      if (!key) return null
      const fileId = typeof voice.file_id === 'string' ? voice.file_id : ''
      if (!fileId) return null
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 120000)
      try {
        const info = await tg(botToken, 'getFile', { file_id: fileId })
        const filePath = info?.result?.file_path
        if (!info?.ok || typeof filePath !== 'string' || !filePath) return null
        const fileRes = await fetch(`https://api.telegram.org/file/bot${botToken}/${filePath}`, { signal: ctrl.signal })
        if (!fileRes.ok) return null
        const audio = await fileRes.arrayBuffer()
        if (!audio.byteLength || audio.byteLength > 20 * 1024 * 1024) return null
        return await groqTranscribeBytes(audio, 'audio/ogg')
      } catch {
        return null
      } finally {
        clearTimeout(timer)
      }
    }

    const handleAmbientChunk = async (
      voiceMsg: Record<string, unknown>,
      session: { chat_id: number; user_id: string; card_message_id: number | null; day: string },
    ) => {
      const vChat = (voiceMsg.chat ?? {}) as Record<string, unknown>
      const chatId = Number(vChat.id)
      const voice = (voiceMsg.voice ?? {}) as Record<string, unknown>
      const messageId = Number(voiceMsg.message_id)
      const link = await linkByChat(chatId)
      const lang = await langForLink(link)
      const day = ambientDay()
      let stats: Record<string, unknown> | null = null
      try {
        const transcript = await tryTranscribeAmbient(voice)
        if (transcript) {
          const { counts, matched, total } = matchHeardWords(transcript, await loadHeardDict())
          if (counts.size > 0) {
            const existing = await heardRowsFor(session.user_id, day)
            const byItem = new Map(existing.map((r) => [r.item, r]))
            const upserts = [...counts.entries()].map(([item, c]) => ({
              user_id: session.user_id,
              day,
              item,
              kind: c.kind,
              count: (byItem.get(item)?.count ?? 0) + c.count,
            }))
            const { error } = await supabaseAdmin
              .from('heard_words')
              .upsert(upserts, { onConflict: 'user_id,day,item' })
            if (error) console.error('reader-bot: heard_words upsert failed')
          }
          stats = {
            seconds: typeof voice.duration === 'number' ? voice.duration : null,
            matched: counts.size,
            hearings: [...counts.values()].reduce((n, c) => n + c.count, 0),
            coverage: total > 0 ? Math.round((matched / total) * 1000) / 1000 : 0,
            ok: true,
          }
        }
      } catch (err) {
        console.error('reader-bot: ambient chunk failed', err)
      }
      // Counts only — never a word list, never text (Doc 22).
      await logEvent(session.user_id, 'ambient_chunk', stats ?? { ok: false })
      // Processed or not, the recording is deleted and the
      // transcript dies with this invocation. That is the law.
      await tg(botToken, 'deleteMessage', { chat_id: chatId, message_id: messageId })
      if (stats?.ok) {
        const fresh = await ambientSessionByChat(chatId)
        if (fresh) {
          if (fresh.day !== day) {
            await supabaseAdmin
              .from('ambient_sessions')
              .update({ day, card_message_id: null })
              .eq('chat_id', chatId)
            fresh.day = day
            fresh.card_message_id = null
          }
          await refreshAmbientCard(chatId, fresh, link, lang)
        }
      } else {
        await sendMessage(botToken, chatId, bt(lang, 'ambient.chunkFailed'))
      }
    }

    // The DM mirror (?dm=1, JWT already validated at routing):
    // deliver the passage the app just cooked to the learner's
    // bot DM, in the passage format (Doc 16 display law: the
    // framing line bold, the passage in a blockquote). The
    // outcome is logged either way (passage_dm, migration
    // 00024) — a mirror that fails silently would repeat the
    // exact sin this night started with.
    const handleDmPassage = async (dm: { userId: string; text: string; seeded: string[] }) => {
      const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      const { data: link } = await supabaseAdmin
        .from('telegram_links')
        .select('chat_id')
        .eq('user_id', dm.userId)
        .maybeSingle()
      if (!link?.chat_id) {
        await logEvent(dm.userId, 'passage_dm', { sent: false, reason: 'not-linked' })
        return json({ ok: true, sent: false })
      }
      const head = dm.seeded.length > 0
        ? `<b>Cooked from your heard words: ${dm.seeded.map(esc).join('、')}</b>`
        : '<b>Cooked in the app just now</b>'
      const text = `${head}\n<blockquote>${esc(dm.text)}</blockquote>\nIt is on your reading side in the app too.`
      const res = await sendMessage(botToken, Number(link.chat_id), text)
      const sent = !!(res as { ok?: boolean } | null)?.ok
      await logEvent(dm.userId, 'passage_dm', { sent, seeded: dm.seeded.length })
      return json({ ok: true, sent })
    }

    // The web automatic path (Doc 22): one chunk posted by the
    // app (?webchunk=1, JWT already validated at routing). Same
    // pipeline as a bot stretch — transcribe, match, count,
    // drop — minus Telegram: there is no message to delete
    // because the audio was never stored anywhere; it arrived
    // in this invocation's memory and dies with it. The reply
    // carries counts only (how many items matched, how many
    // hearings), never words, never text.
    const handleWebChunk = async (chunk: { userId: string; audio: ArrayBuffer; mime: string }) => {
      const day = ambientDay()
      let stats: Record<string, unknown> | null = null
      try {
        const { transcript, error: sttError } = await groqTranscribeDetailed(chunk.audio, chunk.mime)
        if (!transcript) {
          stats = { surface: 'web-auto', ok: false, reason: sttError ?? 'empty' }
        }
        if (transcript) {
          const { counts, matched, total } = matchHeardWords(transcript, await loadHeardDict())
          if (counts.size > 0) {
            const existing = await heardRowsFor(chunk.userId, day)
            const byItem = new Map(existing.map((r) => [r.item, r]))
            const upserts = [...counts.entries()].map(([item, c]) => ({
              user_id: chunk.userId,
              day,
              item,
              kind: c.kind,
              count: (byItem.get(item)?.count ?? 0) + c.count,
            }))
            const { error } = await supabaseAdmin
              .from('heard_words')
              .upsert(upserts, { onConflict: 'user_id,day,item' })
            if (error) console.error('reader-bot: web chunk heard_words upsert failed')
          }
          stats = {
            surface: 'web-auto',
            matched: counts.size,
            hearings: [...counts.values()].reduce((n, c) => n + c.count, 0),
            coverage: total > 0 ? Math.round((matched / total) * 1000) / 1000 : 0,
            ok: true,
          }
        }
      } catch (err) {
        console.error('reader-bot: web chunk failed', err)
      }
      await logEvent(chunk.userId, 'ambient_chunk', stats ?? { surface: 'web-auto', ok: false })
      return json({
        ok: !!stats?.ok,
        matched: typeof stats?.matched === 'number' ? stats.matched : 0,
        hearings: typeof stats?.hearings === 'number' ? stats.hearings : 0,
      })
    }

    // Returns true when the voice note was a listening stretch
    // (an ambient session is open on this chat) — the caller then
    // skips the read-aloud proof entirely.
    const tryAmbientVoice = async (voiceMsg: Record<string, unknown>): Promise<boolean> => {
      const vChat = (voiceMsg.chat ?? {}) as Record<string, unknown>
      const chatId = Number(vChat.id)
      if (!chatId) return false
      const session = await ambientSessionByChat(chatId)
      if (!session) return false
      await handleAmbientChunk(voiceMsg, session)
      return true
    }

    const handleVoiceNote = async (voiceMsg: Record<string, unknown>) => {
      const vChat = (voiceMsg.chat ?? {}) as Record<string, unknown>
      const vFrom = (voiceMsg.from ?? {}) as Record<string, unknown>
      const chatId = Number(vChat.id)
      const voice = (voiceMsg.voice ?? {}) as Record<string, unknown>
      const durationSec = Number(voice.duration ?? 0)

      // Same ownership standard as every callback: the note must be
      // in the linked private chat, from the person who owns it.
      const link = Number.isFinite(chatId) ? await linkByChat(chatId) : null
      if (!link || Number(vFrom.id) !== chatId) {
        if (Number.isFinite(chatId)) await sendMessage(botToken, chatId, bt(telegramLang(), 'link.explainer'))
        return
      }
      const lang = await langForUser(link.user_id)

      // The current passage: the LATEST passage_sent for this
      // learner inside the last 24h (the same metrics-lookup
      // pattern as the 14-day exclusion).
      const dayAgo = new Date(Date.now() - 24 * 3600 * 1000).toISOString()
      const { data: sentRows } = await supabaseAdmin
        .from('metrics_events')
        .select('payload, created_at')
        .eq('user_id', link.user_id)
        .eq('type', 'passage_sent')
        .gte('created_at', dayAgo)
        .order('created_at', { ascending: false })
        .limit(1)
      const currentId = (sentRows?.[0]?.payload as Record<string, unknown> | undefined)?.passageId
      if (typeof currentId !== 'string' || !currentId) {
        await sendMessage(botToken, chatId, bt(lang, 'voice.noPassage'), { reply_markup: continuationKeyboard(lang) })
        return
      }
      const { data: passage } = await supabaseAdmin
        .from('reading_passages')
        .select('id, text, tokens, new_word_candidates')
        .eq('id', currentId)
        .maybeSingle()
      if (!passage) {
        await sendMessage(botToken, chatId, bt(lang, 'voice.passageGone'), { reply_markup: continuationKeyboard(lang) })
        return
      }

      // ---------- the scored proof (amendment #6) ----------
      // With a transcription key, the scored proof runs FIRST and
      // is authoritative when it produces a score: the reply names
      // the reading match honestly (a match against the text,
      // never a pronunciation grade — the web Reader's words,
      // mirrored), at/above the pass line the comfy-read effect
      // applies, and a skipped new word earns Nao's one fix.
      // Below the line nothing is marked — reads here only ever
      // add up, never against the learner. On ANY transcription
      // failure (or no key) control falls through to the v1
      // duration proof below, untouched.
      //
      // Amendment #34 — the repair ladder: when a scored read
      // misses (or passes with a word skipped), the miss is
      // repaired in pieces instead of by repeating the whole
      // passage: the missed sentences one at a time, then the two
      // halves, then the whole passage once more. While a repair
      // is active for this passage, a voice note is graded
      // against the CURRENT piece only — never the whole passage
      // (the 7% failure: the bot asked for one sentence, the
      // owner sent one sentence, and it was scored against
      // everything). And while a repair is active, a note that
      // cannot be transcribed grades NOTHING: the duration proof
      // never grades a piece.
      const fixLineFor = (missed: Record<string, unknown> | null, sentence: string): string => {
        const missedWord = missed ? String(missed.word ?? '') : ''
        if (!missed || !missedWord) return ''
        return bt(lang, 'voice.fix', {
          word: `<b>${esc(missedWord)}</b>`,
          readingSuffix: missed.reading && missed.reading !== missed.word
            ? `（${esc(String(missed.reading))}）`
            : '',
          meaningSuffix: missed.meaning ? ` — ${esc(String(missed.meaning))}` : '',
          sentence: esc(sentence),
        })
      }
      const transcript = await transcribeVoiceNote(voice)
      const repairRow = await loadRepair(link.user_id)
      const repair = repairRow && repairRow.passageId === currentId ? repairRow : null
      if (transcript) {
        const passageText = String(passage.text)
        if (repair) {
          const halves = passageHalves(passageText)
          const target = repair.stage === 'half1' ? (halves?.first ?? passageText)
            : repair.stage === 'half2' ? (halves?.second ?? passageText)
            : repair.stage === 'full' ? passageText
            : (repair.sentences[repair.queue[0]] ?? passageText)
          const chunk = await scoreAgainstTarget(link, passage as Record<string, unknown>, transcript, target)
          const pct = Math.round(chunk.score * 100)
          await logEvent(link.user_id, 'shadow_attempted', {
            passageId: currentId,
            score: Math.round(chunk.score * 1000) / 1000,
            method: 'groq-whisper',
            target: repair.stage === 'sentences' ? 'sentence' : repair.stage === 'full' ? 'passage' : 'half',
          })
          const passed = chunk.score >= READ_ALOUD_PASS_SCORE
          const kb = { reply_markup: voiceResultKeyboard(lang, currentId) }
          if (repair.stage === 'sentences') {
            const current = repair.sentences[repair.queue[0]] ?? passageText
            if (!passed) {
              await sendMessage(botToken, chatId, bt(lang, 'voice.repairSentenceMiss', { pct, sentence: esc(current) }) + fixLineFor(chunk.missed, current), kb)
              return
            }
            const queue = repair.queue.slice(1)
            if (queue.length > 0) {
              await saveRepair(link.user_id, { ...repair, queue })
              await sendMessage(botToken, chatId, bt(lang, 'voice.repairSentenceClear', { pct, done: repair.total - queue.length, total: repair.total, sentence: esc(repair.sentences[queue[0]]) }), kb)
              return
            }
            if (halves) {
              await saveRepair(link.user_id, { ...repair, stage: 'half1', queue: [] })
              await sendMessage(botToken, chatId, bt(lang, 'voice.repairSentencesDone', { pct }) + bt(lang, 'voice.repairHalfIntro', { half: esc(halves.first) }), kb)
            } else {
              await saveRepair(link.user_id, { ...repair, stage: 'full', queue: [] })
              await sendMessage(botToken, chatId, bt(lang, 'voice.repairSentencesDone', { pct }) + bt(lang, 'voice.repairFullIntro'), kb)
            }
            return
          }
          if (repair.stage === 'half1' || repair.stage === 'half2') {
            if (!passed) {
              const mw = chunk.missed ? String(chunk.missed.word ?? '') : ''
              const fix = chunk.missed && mw ? fixLineFor(chunk.missed, sentenceWith(passageText, mw)) : ''
              await sendMessage(botToken, chatId, bt(lang, 'voice.repairHalfMiss', { pct, half: esc(target) }) + fix, kb)
              return
            }
            if (repair.stage === 'half1' && halves) {
              await saveRepair(link.user_id, { ...repair, stage: 'half2' })
              await sendMessage(botToken, chatId, bt(lang, 'voice.repairHalfClear', { pct, half: esc(halves.second) }), kb)
            } else {
              await saveRepair(link.user_id, { ...repair, stage: 'full' })
              await sendMessage(botToken, chatId, bt(lang, 'voice.repairSecondHalfClear', { pct }) + bt(lang, 'voice.repairFullIntro'), kb)
            }
            return
          }
          // stage 'full': the whole passage, graded exactly as a
          // normal full read — the rung that counts.
          if (!passed) {
            const queue = missedSentences(passageText, transcript, chunk.newWords)
            if (queue.length > 0) {
              const sentences = splitPassageSentences(passageText)
              await saveRepair(link.user_id, { passageId: currentId, stage: 'sentences', sentences, queue, total: queue.length })
              await sendMessage(botToken, chatId, bt(lang, 'voice.repairFullMiss', { pct }) + bt(lang, queue.length === 1 ? 'voice.repairStartOne' : 'voice.repairStartMany', { count: queue.length, sentence: esc(sentences[queue[0]]) }), kb)
            } else {
              await sendMessage(botToken, chatId, bt(lang, 'voice.repairFullMissCalm', { pct }), kb)
            }
            return
          }
          await saveRepair(link.user_id, null)
          const repairEffect = await applyVoiceReadEffect(link, currentId, 'voice')
          await sendMessage(botToken, chatId, bt(lang, 'voice.repairComplete', { pct }), kb)
          if (repairEffect.trialUp) {
            await sendMessage(botToken, chatId, botTrialUpCopy(lang, repairEffect.target), { reply_markup: continuationKeyboard(lang) })
          }
          return
        }

        const scored = await scoreAgainstTarget(link, passage as Record<string, unknown>, transcript, passageText)
        const pct = Math.round(scored.score * 100)
        await logEvent(link.user_id, 'shadow_attempted', {
          passageId: currentId,
          score: Math.round(scored.score * 1000) / 1000,
          method: 'groq-whisper',
        })
        const missedWord = scored.missed ? String(scored.missed.word ?? '') : ''
        const fixLine = scored.missed && missedWord
          ? fixLineFor(scored.missed, sentenceWith(passageText, missedWord))
          : ''
        if (scored.score >= READ_ALOUD_PASS_SCORE) {
          const voiceEffect = await applyVoiceReadEffect(link, currentId, 'voice')
          await sendMessage(
            botToken,
            chatId,
            bt(lang, 'voice.matchPass', { pct }) + fixLine,
            { reply_markup: voiceResultKeyboard(lang, currentId) },
          )
          if (voiceEffect.trialUp) {
            await sendMessage(botToken, chatId, botTrialUpCopy(lang, voiceEffect.target), { reply_markup: continuationKeyboard(lang) })
          }
        } else {
          await sendMessage(
            botToken,
            chatId,
            bt(lang, 'voice.matchBelow', { pct }) + fixLine,
            { reply_markup: voiceResultKeyboard(lang, currentId) },
          )
        }
        // Ladder entry: any sentence this read missed — or the
        // sentence holding the skipped word — starts a repair.
        // The first voice note after this one is graded against
        // that sentence alone.
        const queue = missedSentences(passageText, transcript, scored.newWords)
        if (queue.length > 0) {
          const sentences = splitPassageSentences(passageText)
          await saveRepair(link.user_id, { passageId: currentId, stage: 'sentences', sentences, queue, total: queue.length })
          await sendMessage(
            botToken,
            chatId,
            bt(lang, queue.length === 1 ? 'voice.repairStartOne' : 'voice.repairStartMany', { count: queue.length, sentence: esc(sentences[queue[0]]) }),
            { reply_markup: voiceResultKeyboard(lang, currentId) },
          )
        }
        return
      }
      if (repair) {
        // Mid-ladder and the note could not be transcribed: grade
        // NOTHING. The duration proof below judges whole passages;
        // running it here would grade a piece by a whole-passage
        // ruler — the failure this ladder exists to end.
        const halves = passageHalves(String(passage.text))
        const target = repair.stage === 'half1' ? (halves?.first ?? String(passage.text))
          : repair.stage === 'half2' ? (halves?.second ?? String(passage.text))
          : repair.stage === 'full' ? String(passage.text)
          : (repair.sentences[repair.queue[0]] ?? String(passage.text))
        await sendMessage(botToken, chatId, bt(lang, 'voice.repairNotHeard', { chunk: esc(target) }), { reply_markup: voiceResultKeyboard(lang, currentId) })
        return
      }

      const chars = [...String(passage.text)].length
      const win = voiceReadWindow(chars, durationSec)
      await logEvent(link.user_id, 'shadow_attempted', {
        passageId: currentId,
        durationSec,
        expectedSec: Math.round(win.expectedSec * 10) / 10,
        plausible: win.plausible,
      })
      if (!win.plausible) {
        await sendMessage(
          botToken,
          chatId,
          durationSec > win.maxSec
            ? bt(lang, 'voice.durationLong')
            : bt(lang, 'voice.durationQuick'),
          { reply_markup: voiceResultKeyboard(lang, currentId) },
        )
        return
      }

      // Plausible: the read counts. If a feedback tap (or an
      // earlier voice read) already proved this passage, the voice
      // is thanked but never double-counted — the shared effect
      // helper dedupes first, then applies the same transition the
      // scored path uses.
      const voiceEffect = await applyVoiceReadEffect(link, currentId, 'voice')
      await sendMessage(
        botToken,
        chatId,
        bt(lang, 'voice.durationPlausible'),
        { reply_markup: voiceResultKeyboard(lang, currentId) },
      )
      if (voiceEffect.trialUp) {
        await sendMessage(botToken, chatId, botTrialUpCopy(lang, voiceEffect.target), { reply_markup: continuationKeyboard(lang) })
      }
    }

    // ---------- voice job delivery (amendment #6) ----------
    // The worker made the audio; this is the last mile. Download
    // the ogg from the private voice-cache bucket, sendVoice it to
    // the job's chat, cache Telegram's file_id on the passage (so
    // every future send of this passage takes the free file_id
    // path in sendPassageVoice), and mark the job sent. Used by
    // the ?voicejob route (the immediate poke from voice-queue)
    // and by the dispatch sweep (the backstop). Returns whether
    // the voice was delivered; any failure leaves the job `done`
    // for the sweep to retry — delayed, never lost.
    const deliverVoiceJob = async (job: Record<string, unknown>): Promise<boolean> => {
      try {
        const storagePath = typeof job.storage_path === 'string' ? job.storage_path : ''
        const chatId = Number(job.chat_id)
        if (!storagePath || !Number.isFinite(chatId)) return false
        const { data: blob, error } = await supabaseAdmin.storage.from('voice-cache').download(storagePath)
        if (error || !blob) {
          console.error(`reader-bot: voice job audio download failed job=${String(job.id)}`)
          return false
        }
        const bytes = new Uint8Array(await blob.arrayBuffer())
        const form = new FormData()
        form.append('chat_id', String(chatId))
        form.append('voice', new Blob([bytes], { type: 'audio/ogg' }), 'passage.ogg')
        const res = await fetch(`https://api.telegram.org/bot${botToken}/sendVoice`, {
          method: 'POST',
          body: form,
        })
        const body = await res.json().catch(() => null)
        const fileId = body?.result?.voice?.file_id
        if (!body?.ok || typeof fileId !== 'string') {
          console.error(`reader-bot: voice job sendVoice failed status=${res.status} job=${String(job.id)}`)
          return false
        }
        if (typeof job.passage_id === 'string' && job.passage_id) {
          const { error: cacheError } = await supabaseAdmin
            .from('reading_passages')
            .update({ voice_file_id: fileId })
            .eq('id', job.passage_id)
          if (cacheError) console.error('reader-bot: voice job file_id cache write failed')
          // Reactions that teach (issue #53): worker-sent
          // audio is a reaction target too.
          const voiceMsgId = Number(body?.result?.message_id ?? 0)
          if (voiceMsgId) {
            const owner = await linkByChat(chatId)
            await recordReactionTarget(chatId, voiceMsgId, 'passage', job.passage_id, owner?.user_id ?? null)
          }
        }
        const { error: sentError } = await supabaseAdmin
          .from('voice_jobs')
          .update({ status: 'sent', sent_at: new Date().toISOString() })
          .eq('id', String(job.id))
          .eq('status', 'done')
        if (sentError) console.error('reader-bot: voice job sent write failed')
        // Process-and-delete (Landry's rule, 2026-11-15): the
        // durable copy of a passage's voice is Telegram's
        // file_id, cached on the passage above — the bucket
        // object was only the courier. Remove it and the job
        // row so storage never grows with usage. A failure here
        // leaves the 'sent' row for the dispatch janitor to
        // finish; if the file_id write failed, the next serve
        // simply re-synthesizes (sendPassageVoice re-enqueues).
        const { error: rmError } = await supabaseAdmin.storage.from('voice-cache').remove([storagePath])
        if (rmError) console.error('reader-bot: voice job audio cleanup failed')
        else {
          const { error: delError } = await supabaseAdmin.from('voice_jobs').delete().eq('id', String(job.id)).eq('status', 'sent')
          if (delError) console.error('reader-bot: voice job row cleanup failed')
        }
        return true
      } catch (err) {
        console.error('reader-bot: voice job delivery failed', err)
        return false
      }
    }

    const handleVoiceJob = async (jobId: string) => {
      const { data: job } = await supabaseAdmin
        .from('voice_jobs')
        .select('id, passage_id, chat_id, status, storage_path')
        .eq('id', jobId)
        .maybeSingle()
      if (!job) return json({ ok: false, error: 'Job not found' }, 404)
      if (job.status !== 'done') return json({ ok: true, skipped: String(job.status) })
      const delivered = await deliverVoiceJob(job as Record<string, unknown>)
      return json({ ok: delivered })
    }

    // ---------- kanji flash cards (2026-11-15) ----------
    // Landry's ask: when a learner meets NEW kanji, show them
    // many many times in a nice designed visual way — the bot
    // sends a big picture card (the kanji drawn from its stroke
    // paths, readings, meaning, common words) several times a
    // day at first, then across days. Echo offsets from the
    // first meeting: now, +4h, +9h, then days 1, 2, 4, 7.
    // Rendering happens on the Voice Worker (card lane); the
    // PNG is per-kanji and cached in storage forever.
    // Echo schedule (best practice, owner-approved 2026-11-15):
    // three showings the first day, then expanding gaps out to
    // two months — 0h, +4h, +9h, 1d, 2d, 4d, 7d, 14d, 30d, 60d.
    const CARD_ECHO_HOURS = [0, 4, 9, 24, 48, 96, 168, 336, 720, 1440]

    // A card entry is either a bare kanji glyph (string) or a
    // dose word ({ w, r, m }): word cards (owner, 2027-01-02 —
    // "full words like I imagined") card the word itself on the
    // same echo schedule, its reading + gloss riding the row so
    // the quiz grades and the answer teaches.
    const KANJI_CHAR_RE = /[㐀-䶿一-鿿豈-﫿]/
    const registerKanjiCards = async (
      userId: string,
      items: Array<string | { w?: string; r?: string | null; m?: string | null }>,
    ) => {
      const seen = new Set<string>()
      const rows: Array<Record<string, unknown>> = []
      for (const item of items) {
        if (typeof item === 'string') {
          // Never card the basics (old-JLPT N5/N4): a card exists
          // to teach a NEW kanji, and fallback glyphs from a
          // passage include plenty the learner has known for
          // years (owner receipts, 2026-11-15: 日・月・口 cards).
          if (item.length === 1 && !BASIC_KANJI.has(item) && !seen.has(item)) {
            seen.add(item)
            rows.push({ user_id: userId, kanji: item })
          }
          continue
        }
        // Word cards: 2–8 glyphs, at least one kanji. The
        // length cap keeps every callback_data under
        // Telegram's 64-byte limit and the question face
        // readable.
        const w = String(item?.w ?? '').trim()
        if (seen.has(w) || !KANJI_CHAR_RE.test(w)) continue
        const len = [...w].length
        if (len < 2 || len > 8) continue
        seen.add(w)
        rows.push({
          user_id: userId,
          kanji: w,
          reading: String(item?.r ?? '').trim() || null,
          meaning: String(item?.m ?? '').trim() || null,
        })
      }
      if (!rows.length) return
      const { error } = await supabaseAdmin.from('kanji_cards')
        .upsert(rows, { onConflict: 'user_id,kanji', ignoreDuplicates: true })
      if (error) console.error('reader-bot: kanji card register failed', error.message)
    }

    const enqueueCardJob = async (userId: string, kanji: string, chatId?: number) => {
      const { data: existing } = await supabaseAdmin.from('voice_jobs')
        .select('id').eq('kind', 'card').eq('text', kanji)
        .in('status', ['pending', 'claimed']).limit(1)
      if (existing && existing.length > 0) return
      const { error } = await supabaseAdmin.from('voice_jobs')
        .insert({ user_id: userId, kind: 'card', text: kanji, status: 'pending', ...(chatId ? { chat_id: chatId } : {}) })
      if (error) {
        console.error('reader-bot: card job insert failed', error.message)
        return
      }
      await pokeWorker(supabaseAdmin)
    }

    // reading/meaning ride the row only for word cards
    // (migration 00039); single-kanji rows leave them null,
    // their readings living in card-readings.json.
    type CardRow = { user_id: string; kanji: string; sends: number; first_seen_at: string; reading?: string | null; meaning?: string | null }

    const isWordCard = (kanji: string) => [...String(kanji)].length > 1

    // A word card's reading rides its row; rows registered
    // from reactions carry none, so the deck gloss and the
    // JMdict alternates fill the gap — a lookup, never a guess.
    const wordReadingOf = (row: CardRow): string => {
      const direct = String(row.reading ?? '').trim()
      if (direct) return direct
      const gloss = (DECK_GLOSS as Record<string, { reading?: string }>)[row.kanji]
      const alt = (JMDICT_READINGS_ALT as Record<string, string[]>)[row.kanji]
      return String(gloss?.reading ?? alt?.[0] ?? '').trim()
    }

    const cardSignedUrl = async (kanji: string, face: 'answer' | 'question'): Promise<string | null> => {
      const cp = (kanji.codePointAt(0) ?? 0).toString(16)
      const path = face === 'answer' ? `cards/${cp}.png` : `cards/q-${cp}.png`
      const { data, error } = await supabaseAdmin.storage
        .from('voice-cache')
        .createSignedUrl(path, 3600)
      return error || !data?.signedUrl ? null : data.signedUrl
    }

    // Sound keys (issue #40): the phonetic family behind a
    // kanji, generated into the app origin's data. The
    // question caption primes the guess with the key (青
    // reads セイ) only when this kanji keeps that sound; a
    // kanji that breaks its own family hint gets no prime.
    // Fail-open: no data, no hint, the card still sends.
    type SoundKey = { part: string; reading: string; members: string; breakers: Array<{ g: string; r: string }>; selfBreaks: boolean }
    let soundKeysCache: Record<string, SoundKey> | null = null
    const soundKeyFor = async (kanji: string): Promise<SoundKey | null> => {
      try {
        if (!soundKeysCache) {
          const res = await fetch('https://yonde.bleepx.dev/data/kanjidb/sound-keys.json')
          const d = res.ok ? await res.json() : null
          // Cache only a real load: before the data file is
          // live the fetch 404s, and caching that empty
          // answer would mute hints until the isolate dies.
          if (d?.keys) soundKeysCache = d.keys
        }
        return soundKeysCache?.[kanji] ?? null
      } catch {
        return null
      }
    }
    const soundHintFor = async (kanji: string): Promise<string> => {
      const k = await soundKeyFor(kanji)
      return k && !k.selfBreaks ? `Sound hint: ${k.part} ${k.reading}` : ''
    }

    // Authored memory hooks (Elevation 1): the same
    // one-liners the answer face prints, fetched from the
    // app origin like the sound keys. Sparse by design
    // (29 authored), fail-open when absent.
    let hooksCache: Record<string, string> | null = null
    const hookFor = async (kanji: string): Promise<string> => {
      try {
        if (!hooksCache) {
          const res = await fetch('https://yonde.bleepx.dev/data/kanjidb/hooks.json')
          const d = res.ok ? await res.json() : null
          if (d && typeof d === 'object') hooksCache = d as Record<string, string>
        }
        return hooksCache?.[kanji] ?? ''
      } catch {
        return ''
      }
    }

    // Everyday words (owner, 2026-12-23): the words a
    // kanji actually lives in, built from the JMdict
    // common subset by scripts/build-card-words.mjs and
    // fetched like the other card data. Fail-open.
    let cardWordsCache: Record<string, Array<[string, string, string]>> | null = null
    const cardWordsFor = async (kanji: string): Promise<Array<[string, string, string]>> => {
      try {
        if (!cardWordsCache) {
          const res = await fetch('https://yonde.bleepx.dev/data/kanjidb/card-words.json')
          const d = res.ok ? await res.json() : null
          if (d?.words) cardWordsCache = d.words
        }
        return cardWordsCache?.[kanji] ?? []
      } catch {
        return []
      }
    }

    // Field notes (owner, 2026-12-23): where a kanji is
    // met in Japanese life, the situations and the place
    // names, authored in public/data/kanjidb/
    // field-notes.json. Sparse and honest: no note, no
    // section. Fail-open like the rest.
    type FieldNote = { meet?: string; see?: string; place?: string }
    let fieldNotesCache: Record<string, FieldNote> | null = null
    const fieldNoteFor = async (kanji: string): Promise<FieldNote | null> => {
      try {
        if (!fieldNotesCache) {
          const res = await fetch('https://yonde.bleepx.dev/data/kanjidb/field-notes.json')
          const d = res.ok ? await res.json() : null
          if (d?.notes) fieldNotesCache = d.notes
        }
        return fieldNotesCache?.[kanji] ?? null
      } catch {
        return null
      }
    }

    // The hint ladder (owner, 2026-12-23): on the
    // question, the learner can ASK for help, one rung at
    // a time. First the memory hook (what the parts say),
    // then how to read it (the sound family, or the trap
    // warning when this kanji breaks from its family),
    // then the first kana, which helps find the right
    // button without naming it. Deterministic from the
    // kanji's own data, so any card can serve its hints
    // with no saved state.
    const cardHintsFor = async (kanji: string): Promise<string[]> => {
      // A word card's one hint is its meaning — a nudge
      // toward the reading that never names it.
      if (isWordCard(kanji)) {
        const gloss = (DECK_GLOSS as Record<string, { meaning?: string }>)[kanji]
        return gloss?.meaning ? [`It means “${gloss.meaning}”.`] : []
      }
      const hints: string[] = []
      const hook = await hookFor(kanji)
      if (hook) hints.push(hook)
      const key = await soundKeyFor(kanji)
      if (key) {
        hints.push(key.selfBreaks
          ? `Trap: ${key.part} suggests ${key.reading}, but this kanji breaks from its family. It does not read that way.`
          : `Family: ${key.members.split('').join(' ')} read ${key.reading} too, and this kanji keeps that sound.`)
      }
      const readings = await readingsFor(kanji)
      if (readings) {
        const primary = kataToHira(String(readings[0] || '').split('・')[0].trim())
          || String(readings[1] || '').split('・')[0].replace(/[()]/g, '').trim()
        if (primary) hints.push(`It starts with ${primary[0]}.`)
      }
      return hints
    }

    // Card readings (issue #43): what the quiz grades
    // against, fetched from the app origin like the sound
    // keys. Fail-open: no data, no grading, Show answer
    // still works.
    let cardReadingsCache: Record<string, [string, string]> | null = null
    const readingsFor = async (kanji: string): Promise<[string, string] | null> => {
      try {
        if (!cardReadingsCache) {
          const res = await fetch('https://yonde.bleepx.dev/data/kanjidb/card-readings.json')
          const d = res.ok ? await res.json() : null
          if (d?.readings) cardReadingsCache = d.readings
        }
        return cardReadingsCache?.[kanji] ?? null
      } catch {
        return null
      }
    }

    // The card quiz (issue #43): read it, do not grade
    // yourself. One question at a time; the learner replies
    // in hiragana and the bot grades it. State rides the
    // learner_state document like the repair ladder. A
    // pending question never nags: no reminders, and the
    // next batch simply replaces it.
    type CardQuiz = { queue: string[]; current: string; messageId: number; total: number; done: number; right: number; familyLabel: string; options?: string[] }
    const loadCardQuiz = async (userId: string): Promise<CardQuiz | null> => {
      const row = await loadState(userId)
      const st = (row?.state ?? {}) as Record<string, unknown>
      const q = st.cardQuiz as CardQuiz | undefined
      if (!q || typeof q.current !== 'string' || !Array.isArray(q.queue)) return null
      return q
    }
    const saveCardQuiz = async (userId: string, quiz: CardQuiz | null) => {
      const row = await loadState(userId)
      const st = (row?.state ?? {}) as Record<string, unknown>
      const next = { ...st }
      if (quiz) next.cardQuiz = quiz
      else delete next.cardQuiz
      const { error } = await supabaseAdmin
        .from('learner_state')
        .upsert({ user_id: userId, state: next, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
      if (error) console.error('reader-bot: card quiz state write failed')
    }

    type QuizCtx = { pos: number; total: number; familyLabel: string; onDemandChat?: number }

    // Desync jitter (owner fix, 2026-12-07): the schedule
    // anchors on first_seen_at, so a cohort registered
    // together came due at the SAME timestamp — a burst,
    // then weeks of silence. Each card carries a stable
    // per-kanji offset worth up to 10% of its step (added,
    // never subtracted: spacing is a minimum), so cards
    // that start together drift apart at the long steps
    // and never re-bunch.
    const advanceCardSchedule = async (row: CardRow) => {
      const sends = row.sends + 1
      const firstSeen = new Date(row.first_seen_at).getTime()
      const stepH = sends < CARD_ECHO_HOURS.length ? CARD_ECHO_HOURS[sends] : 365 * 24
      let kh = 0
      for (const ch of row.kanji) kh = (kh * 31 + (ch.codePointAt(0) ?? 0)) >>> 0
      const jitterH = (kh % 1000) / 1000 * stepH * 0.1
      const nextDue = new Date(firstSeen + (stepH + jitterH) * 3600_000).toISOString()
      await supabaseAdmin.from('kanji_cards')
        .update({ sends, next_due_at: nextDue, last_sent_at: new Date().toISOString() })
        .eq('user_id', row.user_id).eq('kanji', row.kanji)
      await logEvent(row.user_id, 'kanji_card_sent', { kanji: row.kanji, send: sends })
    }

    // A word card (owner, 2027-01-02): no painted face — the
    // word IS the picture. A text question with the same
    // reading buttons, Hint, Show answer, and echo step as
    // the kanji cards. The reading rides the row (or the
    // deck gloss); without one the card is skipped, never
    // guessed.
    const sendWordCard = async (
      chatId: number,
      row: CardRow,
      ctx?: QuizCtx,
    ): Promise<{ status: string; messageId: number; options: string[] }> => {
      const reading = wordReadingOf(row)
      if (!reading) return { status: 'skipped', messageId: 0, options: [] }
      const head = ctx && ctx.total > 1
        ? `${row.kanji} · ${row.sends + 1}/${CARD_ECHO_HOURS.length} · ${ctx.familyLabel} · ${ctx.pos} of ${ctx.total}`
        : `${row.kanji} · ${row.sends + 1}/${CARD_ECHO_HOURS.length}`
      const quizOpts = readingOptions(row.kanji, reading, '', [], row.sends + 1)
      const optionRows = quizOpts
        ? [0, 2].map((i) => quizOpts.options.slice(i, i + 2).map((opt, j) => ({
            text: opt,
            callback_data: `cardans:${row.kanji}:${row.sends + 1}:${i + j}`,
          })))
        : []
      const hints = await cardHintsFor(row.kanji)
      const tailRow = hints.length
        ? [
            { text: 'Hint', callback_data: `cardhint:${row.kanji}:0` },
            { text: 'Show answer', callback_data: `cardshow:${row.kanji}` },
          ]
        : [{ text: 'Show answer', callback_data: `cardshow:${row.kanji}` }]
      const res = await tg(botToken, 'sendMessage', {
        chat_id: chatId,
        text: [head, 'How do you read this? Tap the reading.'].join('\n'),
        reply_markup: { inline_keyboard: [...optionRows, tailRow] },
      }).catch(() => null) as { ok?: boolean; result?: { message_id?: number } } | null
      if (!res?.ok) return { status: 'failed', messageId: 0, options: [] }
      const messageId = Number(res.result?.message_id ?? 0)
      await recordReactionTarget(chatId, messageId, 'card', row.kanji, row.user_id)
      await advanceCardSchedule(row)
      return { status: 'sent', messageId, options: quizOpts?.options ?? [] }
    }

    const sendKanjiCard = async (
      chatId: number,
      row: CardRow,
      ctx?: QuizCtx,
    ): Promise<{ status: string; messageId: number; options: string[] }> => {
      // Word cards ride the text door — the painted faces
      // are per-kanji renders, a word never has one.
      if (isWordCard(row.kanji)) return sendWordCard(chatId, row, ctx)
      // Retrieval first (the testing effect): the QUESTION
      // face goes out, sound part in coral, and the learner
      // answers with the reading in hiragana (issue #43).
      // Both faces must exist; a missing one queues a
      // render job instead.
      const questionUrl = await cardSignedUrl(row.kanji, 'question')
      const answerUrl = questionUrl ? await cardSignedUrl(row.kanji, 'answer') : null
      if (!questionUrl || !answerUrl) {
        await enqueueCardJob(row.user_id, row.kanji, ctx?.onDemandChat)
        return { status: 'queued', messageId: 0, options: [] }
      }
      const hint = await soundHintFor(row.kanji)
      const head = ctx && ctx.total > 1
        ? `${row.kanji} · ${row.sends + 1}/${CARD_ECHO_HOURS.length} · ${ctx.familyLabel} · ${ctx.pos} of ${ctx.total}`
        : `${row.kanji} · ${row.sends + 1}/${CARD_ECHO_HOURS.length}`
      // Mini quiz (issue #46, owner 2026-12-15): buttons
      // with ways to read it, choose one, right or wrong.
      // Distractors lead with the family's breaker
      // readings, the real trap. Typed hiragana still
      // grades quietly for whoever prefers it.
      const readings = await readingsFor(row.kanji)
      const key = await soundKeyFor(row.kanji)
      const pool = (key?.breakers ?? []).map((b) => b.r)
      const quizOpts = readings
        ? readingOptions(row.kanji, readings[0], readings[1], pool, row.sends + 1)
        : null
      const caption = [head, 'How do you read this? Tap the reading.', hint]
        .filter(Boolean).join('\n')
      const optionRows = quizOpts
        ? [0, 2].map((i) => quizOpts.options.slice(i, i + 2).map((opt, j) => ({
            text: opt,
            // The seed rides the button (owner, 2026-12-23):
            // the options are a deterministic function of
            // kanji + readings + seed, so any card ever
            // sent can be graded from its own buttons
            // alone, with no saved state to expire.
            callback_data: `cardans:${row.kanji}:${row.sends + 1}:${i + j}`,
          })))
        : []
      const hints = await cardHintsFor(row.kanji)
      const tailRow = hints.length
        ? [
            { text: 'Hint', callback_data: `cardhint:${row.kanji}:0` },
            { text: 'Show answer', callback_data: `cardshow:${row.kanji}` },
          ]
        : [{ text: 'Show answer', callback_data: `cardshow:${row.kanji}` }]
      const res = await tg(botToken, 'sendPhoto', {
        chat_id: chatId,
        photo: questionUrl,
        caption,
        reply_markup: {
          inline_keyboard: [
            ...optionRows,
            tailRow,
          ],
        },
      }).catch(() => null) as { ok?: boolean; result?: { message_id?: number } } | null
      if (!res?.ok) return { status: 'failed', messageId: 0, options: [] }
      const messageId = Number(res.result?.message_id ?? 0)
      // Reactions that teach (issue #53): the question face
      // is a reaction target for its owner.
      await recordReactionTarget(chatId, messageId, 'card', row.kanji, row.user_id)
      await advanceCardSchedule(row)
      return { status: 'sent', messageId, options: quizOpts?.options ?? [] }
    }

    // Start a quiz batch: first question out, the rest wait
    // their turn. Family batches carry their label so the
    // pattern is named while it builds.
    const startCardQuiz = async (chatId: number, rows: CardRow[], familyLabel: string, onDemand = false) => {
      if (!rows.length) return 'empty'
      const first = await sendKanjiCard(chatId, rows[0], {
        pos: 1, total: rows.length, familyLabel, onDemandChat: onDemand ? chatId : undefined,
      })
      if (first.status !== 'sent') return first.status
      await saveCardQuiz(rows[0].user_id, {
        queue: rows.slice(1).map((r) => r.kanji),
        current: rows[0].kanji,
        messageId: first.messageId,
        total: rows.length,
        done: 0,
        right: 0,
        familyLabel,
        options: first.options,
      })
      return 'sent'
    }

    const speakReading = async (chatId: number, reading: string) => {
      // The sound itself, after the answer (owner,
      // 2026-12-14): a short voice note of the reading.
      try {
        const bytes = await synthesizeSpeechOgg(reading)
        if (!bytes) return
        const form = new FormData()
        form.append('chat_id', String(chatId))
        form.append('voice', new Blob([bytes], { type: 'audio/ogg' }), 'reading.ogg')
        await fetch(`https://api.telegram.org/bot${botToken}/sendVoice`, {
          method: 'POST',
          body: form,
        })
      } catch (err) {
        console.error('reader-bot: reading voice failed', err)
      }
    }

    // Grade one answer (typed, or Show answer as a miss),
    // swap in the answer face with the verdict, play the
    // reading, then ask the next kanji in the batch.
    const resolveCardQuestion = async (
      chatId: number,
      userId: string,
      quiz: CardQuiz,
      answerText: string | null,
    ): Promise<boolean> => {
      const kanji = quiz.current
      const { data: row } = await supabaseAdmin.from('kanji_cards')
        .select('user_id, kanji, sends, first_seen_at, reading, meaning')
        .eq('user_id', userId).eq('kanji', kanji).maybeSingle()
      // Word cards grade against the row's own reading;
      // kanji cards against card-readings.json.
      const wordRead = isWordCard(kanji) ? wordReadingOf((row ?? { kanji }) as CardRow) : ''
      const readings = isWordCard(kanji)
        ? (wordRead ? [wordRead, ''] as [string, string] : null)
        : await readingsFor(kanji)
      const [on, kun] = readings ?? ['', '']
      const graded = answerText !== null && readings
        ? gradeReading(answerText, on, kun)
        : { correct: false, normalized: '', accepted: [] as string[] }
      const primary = kataToHira(String(on || '').split('・')[0].trim())
        || String(kun || '').split('・')[0].replace(/[()]/g, '').trim()
      const meaning = String(row?.meaning ?? (DECK_GLOSS as Record<string, { meaning?: string }>)[kanji]?.meaning ?? '').trim()
      const url = isWordCard(kanji) ? null : await cardSignedUrl(kanji, 'answer')
      const verdict = !readings
        ? `${kanji}`
        : graded.correct
          ? `✓ ${kanji} ${primary}${meaning ? ` — ${meaning}` : ''}`
          : `${kanji} reads ${primary}.${meaning ? ` ${meaning}.` : ''} It comes back in a few hours.`
      if (isWordCard(kanji) && quiz.messageId) {
        const editRes = await tg(botToken, 'editMessageText', {
          chat_id: chatId,
          message_id: quiz.messageId,
          text: `${verdict} · ${row?.sends ?? ''}/${CARD_ECHO_HOURS.length}`,
          reply_markup: { inline_keyboard: [] },
        }).catch(() => null) as { ok?: boolean } | null
        if (editRes?.ok) {
          await recordReactionTarget(chatId, quiz.messageId, 'card', kanji, userId)
        }
      } else if (url && quiz.messageId) {
        const editRes = await tg(botToken, 'editMessageMedia', {
          chat_id: chatId,
          message_id: quiz.messageId,
          media: {
            type: 'photo',
            media: url,
            caption: `${verdict} · ${row?.sends ?? ''}/${CARD_ECHO_HOURS.length}`,
          },
          reply_markup: { inline_keyboard: [] },
        }).catch(() => null) as { ok?: boolean } | null
        // The answer face is a reaction target in its own
        // right (issue #53): same message, new content.
        if (editRes?.ok) {
          await recordReactionTarget(chatId, quiz.messageId, 'card', kanji, userId)
        }
      }
      if (!graded.correct && readings && row) {
        await supabaseAdmin.from('kanji_cards')
          .update({
            sends: Math.max(0, row.sends - 1),
            next_due_at: new Date(Date.now() + 3 * 3600_000).toISOString(),
          })
          .eq('user_id', userId).eq('kanji', kanji)
      }
      await logEvent(userId, 'kanji_card_sent', {
        kanji,
        action: answerText === null ? 'shown' : graded.correct ? 'read-correct' : 'read-wrong',
        send: row?.sends,
      })
      if (primary) await speakReading(chatId, primary)
      const done = quiz.done + 1
      const right = (quiz.right ?? 0) + (graded.correct ? 1 : 0)
      const [nextKanji, ...rest] = quiz.queue
      if (!nextKanji) {
        await saveCardQuiz(userId, null)
        if (quiz.total > 1) {
          await sendMessage(botToken, chatId, `Batch done: ${right} of ${quiz.total} read right.`)
        }
        return true
      }
      const { data: nextRow } = await supabaseAdmin.from('kanji_cards')
        .select('user_id, kanji, sends, first_seen_at, reading, meaning')
        .eq('user_id', userId).eq('kanji', nextKanji).maybeSingle()
      if (!nextRow) {
        await saveCardQuiz(userId, null)
        return true
      }
      const sent = await sendKanjiCard(chatId, nextRow as CardRow, {
        pos: done + 1, total: quiz.total, familyLabel: quiz.familyLabel,
      })
      if (sent.status !== 'sent') {
        await saveCardQuiz(userId, null)
        return true
      }
      await saveCardQuiz(userId, {
        queue: rest,
        current: nextKanji,
        messageId: sent.messageId,
        total: quiz.total,
        done,
        right,
        familyLabel: quiz.familyLabel,
        options: sent.options,
      })
      return true
    }

    // The dispatch sweep: every linked learner's due echoes go
    // out in their daytime (07:00–21:59 local), in batches of
    // at most 4, with at least ~2 hours between batches — a
    // few calm batches a day, never a drip (owner, 2026-11-15:
    // a batch every 30 minutes all afternoon was too much).
    const CARD_BATCH_GAP_MS = 2 * 3600_000
    const deliverDueCards = async () => {
      const { data: links } = await supabaseAdmin
        .from('telegram_links').select('user_id, chat_id, tz')
      for (const link of links ?? []) {
        try {
          const tz = String(link.tz || 'Asia/Tokyo')
          const hour = Number(new Intl.DateTimeFormat('en-US', {
            hour: 'numeric', hourCycle: 'h23', timeZone: tz,
          }).format(new Date()))
          if (!(hour >= 7 && hour <= 21)) continue
          const { data: lastRows } = await supabaseAdmin.from('kanji_cards')
            .select('last_sent_at').eq('user_id', link.user_id)
            .not('last_sent_at', 'is', null)
            .order('last_sent_at', { ascending: false }).limit(1)
          const lastSent = lastRows?.[0]?.last_sent_at
            ? new Date(String(lastRows[0].last_sent_at)).getTime() : 0
          if (Date.now() - lastSent < CARD_BATCH_GAP_MS) continue
          const { data: due } = await supabaseAdmin.from('kanji_cards')
            .select('user_id, kanji, sends, first_seen_at, reading, meaning')
            .eq('user_id', link.user_id)
            .lte('next_due_at', new Date().toISOString())
            .lt('sends', CARD_ECHO_HOURS.length)
            .order('next_due_at', { ascending: true }).limit(4)
          let rows = (due ?? []) as CardRow[]
          if (!rows.length) {
            // Daily floor (owner fix, 2026-12-07): when
            // nothing is due and no card has gone out
            // today, pull the nearest upcoming card
            // forward — one card — so the deck never
            // goes silent while showings remain. The
            // long echo steps otherwise align into
            // whole cardless weeks.
            const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz })
            const sentToday = lastSent > 0 && dayFmt.format(new Date(lastSent)) === dayFmt.format(new Date())
            if (!sentToday) {
              const { data: next } = await supabaseAdmin.from('kanji_cards')
                .select('user_id, kanji, sends, first_seen_at, reading, meaning')
                .eq('user_id', link.user_id)
                .lt('sends', CARD_ECHO_HOURS.length)
                .order('next_due_at', { ascending: true }).limit(1)
              rows = (next ?? []) as CardRow[]
            }
          }
          // Family batch (issue #43): when the lead card
          // has a sound family, its keepers join the same
          // batch, registered into the deck if new, so the
          // similar sounds are read together and the
          // pattern builds. Asked one at a time.
          let familyLabel = ''
          if (rows.length) {
            const key = await soundKeyFor(rows[0].kanji)
            if (key && key.members) {
              familyLabel = `Same sound family · ${key.part} ${key.reading}`
              const have = new Set(rows.map((r) => r.kanji))
              const keepers = [...key.members]
                .filter((k) => !have.has(k))
                .slice(0, Math.max(0, 4 - rows.length))
              if (keepers.length) {
                await registerKanjiCards(link.user_id, keepers)
                const { data: keeperRows } = await supabaseAdmin.from('kanji_cards')
                  .select('user_id, kanji, sends, first_seen_at, reading, meaning')
                  .eq('user_id', link.user_id)
                  .in('kanji', keepers)
                const byKanji = new Map(
                  ((keeperRows ?? []) as CardRow[]).map((r) => [r.kanji, r]),
                )
                for (const k of keepers) {
                  const r = byKanji.get(k)
                  if (r) rows.push(r)
                }
              }
            }
          }
          await startCardQuiz(Number(link.chat_id), rows, familyLabel)
        } catch (err) {
          console.error('reader-bot: card delivery failed for a learner', err)
        }
      }
    }

    const handleCardJob = async (jobId: string) => {
      const { data: job } = await supabaseAdmin.from('voice_jobs')
        .select('id, text, status, chat_id').eq('id', jobId).eq('kind', 'card').maybeSingle()
      if (!job) return json({ ok: false, error: 'Job not found' }, 404)
      if (job.status !== 'done') return json({ ok: true, skipped: String(job.status) })
      // An on-demand job (a learner just tapped /card and
      // is waiting) delivers itself the moment its faces
      // land (owner, 2026-12-23). Jobs without a chat keep
      // the calm rule below: the dispatch sweep delivers.
      if (job.chat_id) {
        const { data: link } = await supabaseAdmin.from('telegram_links')
          .select('user_id').eq('chat_id', job.chat_id).maybeSingle()
        const { data: row } = link?.user_id
          ? await supabaseAdmin.from('kanji_cards')
            .select('user_id, kanji, sends, first_seen_at, reading, meaning')
            .eq('user_id', link.user_id).eq('kanji', job.text).maybeSingle()
          : { data: null }
        await supabaseAdmin.from('voice_jobs').delete().eq('id', jobId)
        if (row) await startCardQuiz(Number(job.chat_id), [row as CardRow], '', true)
        return json({ ok: true, delivered: row ? 1 : 0 })
      }
      // The render is cached in storage — and that is all
      // that happens here. Delivery belongs to the dispatch
      // sweep alone, so cards arrive in the calm batch rhythm
      // instead of trickling in one by one as renders finish
      // (owner, 2026-11-15).
      // Process-and-delete: the PNG lives in storage; the job
      // row was only the courier.
      await supabaseAdmin.from('voice_jobs').delete().eq('id', jobId)
      return json({ ok: true, delivered: 0 })
    }

    // Card callbacks: Show answer swaps the question photo for
    // the full card (same message, media edit); Got it leaves
    // the schedule as advanced at send; Forgot it repeats THIS
    // step in ~3 hours instead of moving on.
    const handleCardCallback = async (cb: Record<string, unknown>) => {
      const data = String(cb.data ?? '')
      const kanji = data.split(':')[1] ?? ''
      const msg = (cb.message ?? {}) as Record<string, unknown>
      const chatId = Number((msg.chat as Record<string, unknown> | undefined)?.id ?? 0)
      const messageId = Number(msg.message_id ?? 0)
      if (!kanji || !chatId || !messageId) return
      const answer = (text: string) =>
        tg(botToken, 'answerCallbackQuery', { callback_query_id: String(cb.id), text }).catch(() => null)
      const clearButtons = () =>
        tg(botToken, 'editMessageReplyMarkup', {
          chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] },
        }).catch(() => null)
      const { data: link } = await supabaseAdmin.from('telegram_links')
        .select('user_id').eq('chat_id', chatId).maybeSingle()
      if (!link?.user_id) { await answer(''); return }
      const { data: row } = await supabaseAdmin.from('kanji_cards')
        .select('user_id, kanji, sends, first_seen_at, reading, meaning')
        .eq('user_id', link.user_id).eq('kanji', kanji).maybeSingle()
      if (data.startsWith('cardans:')) {
        // A tapped reading button (issue #46): grade the
        // chosen option exactly like a typed answer.
        // Buttons must always work (owner, 2026-12-23:
        // even on cards from days ago), so grading never
        // depends on the saved quiz alone. The saved quiz
        // wins when it is this very message (a batch in
        // flight continues); otherwise the options are
        // rebuilt deterministically from the seed on the
        // button, or, for buttons sent before seeds, from
        // the step number in the message caption.
        const parts = data.split(':')
        let idx = Number(parts[2])
        let seed: number | null = null
        if (parts.length >= 4) { seed = Number(parts[2]); idx = Number(parts[3]) }
        const quiz = await loadCardQuiz(link.user_id)
        if (quiz && quiz.current === kanji && quiz.messageId === messageId && quiz.options?.[idx]) {
          await answer('')
          await resolveCardQuestion(chatId, link.user_id, { ...quiz, messageId }, quiz.options[idx])
          return
        }
        const wordRead = isWordCard(kanji) && row ? wordReadingOf(row as CardRow) : ''
        const readings = isWordCard(kanji)
          ? (wordRead ? [wordRead, ''] as [string, string] : null)
          : await readingsFor(kanji)
        if (!readings || !row) { await answer(''); return }
        if (seed === null || Number.isNaN(seed)) {
          const cap = String(msg.caption ?? msg.text ?? '')
          const m = cap.match(/·\s*(\d+)\s*\//)
          seed = m ? Number(m[1]) : row.sends
        }
        const key = await soundKeyFor(kanji)
        const pool = (key?.breakers ?? []).map((b) => b.r)
        const rebuilt = readingOptions(kanji, readings[0], readings[1], pool, seed)
        if (!rebuilt || !rebuilt.options?.[idx]) { await answer(''); return }
        await answer('')
        if (!quiz || quiz.current === kanji) {
          await resolveCardQuestion(chatId, link.user_id, {
            queue: [], current: kanji, messageId, total: 1, done: 0, right: 0,
            familyLabel: '', options: rebuilt.options,
          }, rebuilt.options[idx])
        } else {
          // A batch for another kanji is in flight: grade
          // this card on its own and leave the batch
          // state untouched.
          const graded = gradeReading(rebuilt.options[idx], readings[0], readings[1])
          const primary = kataToHira(String(readings[0] || '').split('・')[0].trim())
            || String(readings[1] || '').split('・')[0].replace(/[()]/g, '').trim()
          const url = isWordCard(kanji) ? null : await cardSignedUrl(kanji, 'answer')
          const verdictText = `${graded.correct ? `✓ ${kanji} ${primary}` : `${kanji} reads ${primary}. It comes back in a few hours.`} · ${row.sends}/${CARD_ECHO_HOURS.length}`
          if (isWordCard(kanji)) {
            const editRes = await tg(botToken, 'editMessageText', {
              chat_id: chatId, message_id: messageId, text: verdictText,
              reply_markup: { inline_keyboard: [] },
            }).catch(() => null) as { ok?: boolean } | null
            if (editRes?.ok) await recordReactionTarget(chatId, messageId, 'card', kanji, link.user_id)
          } else if (url) {
            const editRes = await tg(botToken, 'editMessageMedia', {
              chat_id: chatId, message_id: messageId,
              media: { type: 'photo', media: url, caption: verdictText },
              reply_markup: { inline_keyboard: [] },
            }).catch(() => null) as { ok?: boolean } | null
            if (editRes?.ok) await recordReactionTarget(chatId, messageId, 'card', kanji, link.user_id)
          }
          if (!graded.correct) {
            await supabaseAdmin.from('kanji_cards')
              .update({ sends: Math.max(0, row.sends - 1), next_due_at: new Date(Date.now() + 3 * 3600_000).toISOString() })
              .eq('user_id', link.user_id).eq('kanji', kanji)
          }
          await logEvent(link.user_id, 'kanji_card_sent', {
            kanji, action: graded.correct ? 'read-correct' : 'read-wrong', send: row.sends,
          })
          if (primary) await speakReading(chatId, primary)
        }
        return
      }
      if (data.startsWith('cardshow:')) {
        // Show answer is the escape, and it counts as a
        // miss (issue #43): the reading was not produced.
        // Inside a quiz it resolves the question and asks
        // the next; on an old message it just swaps.
        await answer('')
        const quiz = await loadCardQuiz(link.user_id)
        if (quiz && quiz.current === kanji) {
          await resolveCardQuestion(chatId, link.user_id, { ...quiz, messageId }, null)
          return
        }
        if (isWordCard(kanji)) {
          // A word card's answer is text: the reading, the
          // gloss, and the count — no painted face exists.
          if (!row) return
          const wr = wordReadingOf(row as CardRow)
          if (!wr) return
          const wm = String(row.meaning ?? (DECK_GLOSS as Record<string, { meaning?: string }>)[kanji]?.meaning ?? '').trim()
          const showRes = await tg(botToken, 'editMessageText', {
            chat_id: chatId,
            message_id: messageId,
            text: `${kanji} reads ${kataToHira(wr)}.${wm ? ` ${wm}.` : ''} · ${row.sends}/${CARD_ECHO_HOURS.length}`,
            reply_markup: { inline_keyboard: [] },
          }).catch(() => null) as { ok?: boolean } | null
          if (showRes?.ok) {
            await recordReactionTarget(chatId, messageId, 'card', kanji, link.user_id)
          }
          return
        }
        const url = await cardSignedUrl(kanji, 'answer')
        if (!url || !row) return
        const showRes = await tg(botToken, 'editMessageMedia', {
          chat_id: chatId,
          message_id: messageId,
          media: {
            type: 'photo',
            media: url,
            caption: `${kanji} · ${row.sends}/${CARD_ECHO_HOURS.length}`,
          },
          reply_markup: { inline_keyboard: [] },
        }).catch(() => null) as { ok?: boolean } | null
        if (showRes?.ok) {
          await recordReactionTarget(chatId, messageId, 'card', kanji, link.user_id)
        }
        return
      }
      if (data.startsWith('cardhint:')) {
        // One rung per tap (owner, 2026-12-23): the next
        // hint joins the caption, the button counts up,
        // and at the top of the ladder the button leaves.
        // The caption and keyboard ride the message
        // itself, so hints work on any card that carries
        // the button, whenever it was sent.
        const shown = Number(data.split(':')[2] ?? 0)
        const hints = await cardHintsFor(kanji)
        if (!hints.length || shown >= hints.length) { await answer('No more hints'); return }
        const cap = String(msg.caption ?? msg.text ?? '')
        const next = `${cap}\nHint ${shown + 1}: ${hints[shown]}`
        if (next.length > 1000) { await answer(hints[shown]); return }
        const kb = ((msg.reply_markup ?? {}) as Record<string, unknown>).inline_keyboard as
          Array<Array<{ text: string; callback_data?: string }>> | undefined
        const newKb = (kb ?? []).map((r) => r.flatMap((b) => {
          if (!b.callback_data?.startsWith('cardhint:')) return [b]
          return shown + 1 < hints.length
            ? [{ ...b, callback_data: `cardhint:${kanji}:${shown + 1}` }]
            : []
        })).filter((r) => r.length)
        if (isWordCard(kanji)) {
          await tg(botToken, 'editMessageText', {
            chat_id: chatId, message_id: messageId, text: next,
            reply_markup: { inline_keyboard: newKb },
          }).catch(() => null)
        } else {
          await tg(botToken, 'editMessageCaption', {
            chat_id: chatId, message_id: messageId, caption: next,
            reply_markup: { inline_keyboard: newKb },
          }).catch(() => null)
        }
        await answer('')
        await logEvent(link.user_id, 'kanji_card_sent', { kanji, action: 'hint', level: shown + 1 })
        return
      }
      if (data.startsWith('cardgot:')) {
        await answer('✓')
        await clearButtons()
        if (row) await logEvent(link.user_id, 'kanji_card_sent', { kanji, action: 'got', send: row.sends })
        return
      }
      if (data.startsWith('cardforgot:')) {
        await answer('It comes back in a few hours')
        await clearButtons()
        if (row) {
          await supabaseAdmin.from('kanji_cards')
            .update({
              sends: Math.max(0, row.sends - 1),
              next_due_at: new Date(Date.now() + 3 * 3600_000).toISOString(),
            })
            .eq('user_id', link.user_id).eq('kanji', kanji)
          await logEvent(link.user_id, 'kanji_card_sent', { kanji, action: 'forgot', send: row.sends })
        }
        return
      }
    }


    // ---------- group mode (issue #47, owner 2026-12-15) ----------
    // Add Yonde to a group; when a card is sent everybody
    // answers and the group gets a scoreboard. Commands and
    // button callbacks reach the bot under Telegram's default
    // group privacy mode, so no BotFather change is needed.
    // A linked member's group answer also moves their
    // personal deck: progress translates both ways.
    const groupScoreboard = async (chatId: number): Promise<string> => {
      const { data: scores } = await supabaseAdmin.from('group_scores')
        .select('telegram_id, display_name, correct, total')
        .eq('chat_id', chatId)
        .order('correct', { ascending: false })
        .limit(10)
      if (!scores?.length) return 'No answers yet. Send /card and everybody taps a reading.'
      const lines = ['Scoreboard']
      for (const [i, sc] of scores.entries()) {
        const pct = sc.total ? Math.round((sc.correct / sc.total) * 100) : 0
        lines.push(`${i + 1}. ${sc.display_name || 'Learner'} · ${sc.correct}/${sc.total} · ${pct}%`)
      }
      return lines.join('\n')
    }

    const startGroupRound = async (chatId: number, starter: Record<string, unknown>, forcedKanji = '') => {
      // Kanji choice: the starter's next due family card when
      // linked, else a rotating sound-family kanji, so the
      // hint and the trap both teach. A forced kanji (the
      // fire reaction asking for more of a family, issue
      // #53) wins when it can build a round.
      const starterId = Number(starter.id)
      const { data: starterLink } = await supabaseAdmin.from('telegram_links')
        .select('user_id').eq('chat_id', starterId).maybeSingle()
      let kanji = forcedKanji
      if (!kanji && chatId < 0) {
        // Group alignment (issue #91): a round in a group
        // serves the GROUP, not the starter. The kanji is
        // the most overdue due card, at the group's shared
        // level, across every linked member; sound-family
        // holders first, as below. Any failure here falls
        // through to the starter's deck, unchanged.
        try {
          const picture = await groupSharedPicture(chatId)
          if (picture.shared) {
            const candidates: Array<{ kanji: string; due: string }> = []
            for (const m of picture.members) {
              if (!m.linked || !m.userId || m.band !== picture.shared) continue
              const { data: due } = await supabaseAdmin.from('kanji_cards')
                .select('kanji, next_due_at').eq('user_id', m.userId)
                .lt('sends', CARD_ECHO_HOURS.length)
                .order('next_due_at', { ascending: true }).limit(12)
              for (const row of due ?? []) {
                const r = row as Record<string, unknown>
                const k = String(r.kanji)
                // Rounds are single-kanji surfaces: word cards
                // stay in their owners' private decks.
                if ([...k].length !== 1) continue
                candidates.push({ kanji: k, due: String(r.next_due_at ?? '') })
              }
            }
            candidates.sort((a, b) => a.due.localeCompare(b.due))
            for (const c of candidates) {
              if (await soundKeyFor(c.kanji)) { kanji = c.kanji; break }
            }
            if (!kanji && candidates.length) kanji = candidates[0].kanji
          }
        } catch (err) {
          console.error('reader-bot: group alignment failed, starter deck serves', err)
        }
      }
      if (!kanji && starterLink?.user_id) {
        const { data: due } = await supabaseAdmin.from('kanji_cards')
          .select('kanji').eq('user_id', starterLink.user_id)
          .order('next_due_at', { ascending: true }).limit(12)
        const singles = (due ?? []).filter((row) => [...String(row.kanji)].length === 1)
        for (const row of singles) {
          if (await soundKeyFor(row.kanji)) { kanji = row.kanji; break }
        }
        if (!kanji && singles.length) kanji = singles[0].kanji
      }
      if (!kanji) {
        const keys = soundKeysCache ? Object.keys(soundKeysCache) : []
        if (!keys.length) await soundKeyFor('晴')
        const pool = soundKeysCache ? Object.keys(soundKeysCache) : ['晴']
        kanji = pool[Math.floor(Date.now() / 3600_000) % pool.length]
      }
      const readings = await readingsFor(kanji)
      if (!readings) {
        await sendMessage(botToken, chatId, 'The card shelf is warming up. Try /card again in a minute.')
        return
      }
      const key = await soundKeyFor(kanji)
      const quiz = readingOptions(kanji, readings[0], readings[1],
        (key?.breakers ?? []).map((b) => b.r), Math.floor(Date.now() / 1000))
      if (!quiz) return
      // One live round per group: a new /card closes the old.
      await supabaseAdmin.from('group_quiz_rounds')
        .update({ active: false }).eq('chat_id', chatId).eq('active', true)
      const { data: round } = await supabaseAdmin.from('group_quiz_rounds')
        .insert({
          chat_id: chatId, kanji, options: quiz.options,
          correct_index: quiz.correctIndex, starter_id: starterId,
        })
        .select('id').single()
      if (!round) return
      const hint = key && !key.selfBreaks ? `\nSound hint: ${key.part} ${key.reading}` : ''
      const caption = chatId < 0
        ? `${kanji} · How do you read this? Everybody tap a reading.${hint}`
        : `${kanji} · How do you read this? Tap a reading.${hint}`
      const keyboard = {
        inline_keyboard: [
          ...[0, 2].map((i) => quiz.options.slice(i, i + 2).map((opt, j) => ({
            text: opt, callback_data: `gans:${round.id}:${i + j}`,
          }))),
          [{ text: 'Reveal answer', callback_data: `greveal:${round.id}` }],
        ],
      }
      const url = await cardSignedUrl(kanji, 'question')
      let messageId = 0
      if (url) {
        const res = await tg(botToken, 'sendPhoto', {
          chat_id: chatId, photo: url, caption, reply_markup: keyboard,
        }).catch(() => null) as { ok?: boolean; result?: { message_id?: number } } | null
        messageId = Number(res?.result?.message_id ?? 0)
      } else {
        if (starterLink?.user_id) await enqueueCardJob(starterLink.user_id, kanji)
        const res = await tg(botToken, 'sendMessage', {
          chat_id: chatId, text: caption, reply_markup: keyboard,
        }).catch(() => null) as { ok?: boolean; result?: { message_id?: number } } | null
        messageId = Number(res?.result?.message_id ?? 0)
      }
      if (messageId) {
        await supabaseAdmin.from('group_quiz_rounds')
          .update({ message_id: messageId }).eq('id', round.id)
        // Reactions that teach (issue #53): the round
        // question is a reaction target.
        await recordReactionTarget(chatId, messageId, 'round', String(round.id), null)
      }
    }

    const handleGroupCallback = async (cb: Record<string, unknown>) => {
      const data = String(cb.data ?? '')
      const from = (cb.from ?? {}) as Record<string, unknown>
      const msg = (cb.message ?? {}) as Record<string, unknown>
      const chatId = Number((msg.chat as Record<string, unknown> | undefined)?.id ?? 0)
      const messageId = Number(msg.message_id ?? 0)
      const answer = (text: string) =>
        tg(botToken, 'answerCallbackQuery', { callback_query_id: String(cb.id), text }).catch(() => null)
      const roundId = data.split(':')[1] ?? ''
      const { data: round } = await supabaseAdmin.from('group_quiz_rounds')
        .select('id, chat_id, kanji, options, correct_index, answers, active')
        .eq('id', roundId).maybeSingle()
      if (!round || Number(round.chat_id) !== chatId) { await answer(''); return }
      const options = (round.options ?? []) as string[]
      const primary = options[Number(round.correct_index)] ?? ''

      if (data.startsWith('greveal:')) {
        await answer('')
        if (!round.active) return
        await supabaseAdmin.from('group_quiz_rounds')
          .update({ active: false }).eq('id', round.id)
        const answers = (round.answers ?? {}) as Record<string, { name: string; correct: boolean }>
        const names = Object.values(answers)
        const right = names.filter((a) => a.correct).length
        const verdict = `${round.kanji} reads ${primary}. ${right} of ${names.length} got it.`
        const url = await cardSignedUrl(round.kanji, 'answer')
        if (url && messageId) {
          const revealRes = await tg(botToken, 'editMessageMedia', {
            chat_id: chatId, message_id: messageId,
            media: { type: 'photo', media: url, caption: verdict },
            reply_markup: { inline_keyboard: [] },
          }).catch(() => null) as { ok?: boolean } | null
          // The revealed answer face becomes a card target
          // (issue #53), replacing the round target on the
          // same message.
          if (revealRes?.ok) {
            await recordReactionTarget(chatId, messageId, 'card', round.kanji, null, true)
          }
        } else if (messageId) {
          await tg(botToken, 'editMessageText', {
            chat_id: chatId, message_id: messageId, text: verdict,
            reply_markup: { inline_keyboard: [] },
          }).catch(() => null)
        }
        await sendMessage(botToken, chatId, await groupScoreboard(chatId))
        return
      }

      // gans: a tapped reading. One answer per member; the
      // toast verdict is private to the tapper.
      const idx = Number(data.split(':')[2])
      const telegramId = Number(from.id)
      const name = String(from.first_name ?? from.username ?? 'Learner')
      if (!round.active) { await answer('This round is closed. Send /card for the next.'); return }
      const answers = { ...((round.answers ?? {}) as Record<string, unknown>) }
      if (answers[String(telegramId)]) { await answer('Already locked in.'); return }
      const correct = idx === Number(round.correct_index)
      answers[String(telegramId)] = { name, idx, correct }
      await supabaseAdmin.from('group_quiz_rounds')
        .update({ answers }).eq('id', round.id)
      const { data: score } = await supabaseAdmin.from('group_scores')
        .select('correct, total').eq('chat_id', chatId).eq('telegram_id', telegramId).maybeSingle()
      await supabaseAdmin.from('group_scores').upsert({
        chat_id: chatId, telegram_id: telegramId, display_name: name,
        correct: (score?.correct ?? 0) + (correct ? 1 : 0),
        total: (score?.total ?? 0) + 1,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'chat_id,telegram_id' })
      await answer(correct ? `✓ ${round.kanji} ${primary}` : `✗ ${round.kanji} reads ${primary}`)
      // Progress translates: a linked member's personal deck
      // moves with their group answer.
      const { data: link } = await supabaseAdmin.from('telegram_links')
        .select('user_id').eq('chat_id', telegramId).maybeSingle()
      if (link?.user_id) {
        await registerKanjiCards(link.user_id, [round.kanji])
        const { data: card } = await supabaseAdmin.from('kanji_cards')
          .select('sends, first_seen_at').eq('user_id', link.user_id)
          .eq('kanji', round.kanji).maybeSingle()
        if (card && !correct) {
          await supabaseAdmin.from('kanji_cards')
            .update({
              sends: Math.max(0, card.sends - 1),
              next_due_at: new Date(Date.now() + 3 * 3600_000).toISOString(),
            })
            .eq('user_id', link.user_id).eq('kanji', round.kanji)
        }
        await logEvent(link.user_id, 'kanji_card_sent', {
          kanji: round.kanji,
          action: correct ? 'group-correct' : 'group-wrong',
        })
      }
    }

    // ---------- reactions that teach (issue #53) ----------
    // A reaction on a bot message is a learning action.
    // Six emoji, one job each: thumbs up got it, 100 fully
    // got it, thinking face explain, heart keep it, fire
    // more like this, thumbs down too hard. One action per
    // person per message per emoji, claimed in
    // reaction_actions before anything runs. Score emoji
    // never reply; removing one silently reverses only
    // its score. Everything here is fail-open: a reaction
    // error is logged and swallowed, never a failed
    // webhook. Privacy: the tables store telegram ids and
    // content refs (which card, which passage) only,
    // never the text of anything a member wrote. The set
    // is Telegram's standard reaction set, no custom
    // emoji, so it works in every group as it ships.
    const REACTION_SCORE: Record<string, number> = { '❤': 1, '💯': 2 }
    // The heart is the hero (owner, 2026-12-23): the
    // double tap is Telegram's default quick reaction,
    // the gesture everyone already has, so it carries
    // the combined claim: got it (+1) and keep it.
    // Thumbs up steps down to a light seen mark, no
    // points, handled in the kind branches below.
    const REACTION_KNOWN = ['👍', '💯', '🤔', '❤', '🔥', '👎']
    const reactionKey = (e: string) => e.replace(/\uFE0F/g, '')
    const emojiSetOf = (list: unknown): Set<string> => {
      const out = new Set<string>()
      if (Array.isArray(list)) {
        for (const r of list as Array<Record<string, unknown>>) {
          if (r?.type === 'emoji' && typeof r.emoji === 'string') out.add(reactionKey(r.emoji))
        }
      }
      return out
    }
    // Returns the sent message's id: content replies
    // register themselves as reaction targets, so a
    // reaction on the reply acts on what it explains
    // (owner, 2026-12-23, the passage words reply: his
    // heart on it landed nowhere because the reply was
    // never a target, the explain-card gap one surface
    // over).
    // Fire-reaction card sends (issue #79): a card the
    // fire picks may need a render first (its faces were
    // purged, or it is brand new). A bare sendKanjiCard
    // queues that render and goes silent, and a queued
    // render with no chat on the job delivers nowhere:
    // the owner fired on a finished card, the fallback
    // card rendered six seconds later, and nothing ever
    // arrived. Reaction sends therefore carry the chat
    // as the job's on-demand delivery, like /card does,
    // and a queued or failed send answers the tap.
    const sendReactionCard = async (
      chatId: number, messageId: number, row: CardRow,
    ): Promise<void> => {
      const res = await sendKanjiCard(chatId, row, {
        pos: 1, total: 1, familyLabel: '', onDemandChat: chatId,
      })
      if (res.status === 'queued') {
        await reactionReply(chatId, messageId,
          'Drawing that card now. It arrives here in a few seconds.')
      } else if (res.status === 'failed') {
        await reactionReply(chatId, messageId,
          'That card would not draw just now. It stays in your deck for its next turn.')
      }
    }
    const reactionReply = async (chatId: number, messageId: number, text: string) => {
      const sent = await sendMessage(botToken, chatId, text, {
        reply_parameters: { message_id: messageId },
      }).catch(() => null) as { ok?: boolean; result?: { message_id?: number } } | null
      return sent?.ok ? Number(sent.result?.message_id ?? 0) : 0
    }
    // Group reaction points ride group_scores like quiz
    // answers: correct and total move together, so the
    // board's fraction and percent stay honest, and a
    // reversal subtracts the same pair.
    const addGroupReactionScore = async (
      chatId: number, telegramId: number, name: string, delta: number,
    ) => {
      const { data: score } = await supabaseAdmin.from('group_scores')
        .select('correct, total').eq('chat_id', chatId).eq('telegram_id', telegramId).maybeSingle()
      await supabaseAdmin.from('group_scores').upsert({
        chat_id: chatId, telegram_id: telegramId, display_name: name,
        correct: Math.max(0, (score?.correct ?? 0) + delta),
        total: Math.max(0, (score?.total ?? 0) + delta),
        updated_at: new Date().toISOString(),
      }, { onConflict: 'chat_id,telegram_id' })
    }
    const cardRowFor = async (userId: string, kanji: string) => {
      const { data } = await supabaseAdmin.from('kanji_cards')
        .select('user_id, kanji, sends, first_seen_at, reading, meaning')
        .eq('user_id', userId).eq('kanji', kanji).maybeSingle()
      return (data ?? null) as CardRow | null
    }
    // The explain reply for a card (owner, 2026-12-23,
    // deepened the same day): the answer face, captioned
    // with the readings, the memory hook, the sound
    // family, the everyday words the kanji lives in, and
    // its field note: where you will actually meet it,
    // the situations, and a place name when it has one.
    // The reply is itself a reaction target, so reacting
    // to the explanation works like reacting to the card.
    const explainCardReaction = async (
      chatId: number, messageId: number, kanji: string, ownerUserId?: string | null,
    ) => {
      // A word card explains itself in text: the reading,
      // the gloss, and the words around it when the deck
      // has any — no painted face exists for a word.
      if (isWordCard(kanji)) {
        const row = ownerUserId ? await cardRowFor(ownerUserId, kanji) : null
        const gloss = (DECK_GLOSS as Record<string, { reading?: string; meaning?: string }>)[kanji]
        const reading = row?.reading || gloss?.reading || ''
        const meaning = row?.meaning || gloss?.meaning || ''
        const lines = [
          reading ? `${kanji} reads ${kataToHira(reading)}.` : `${kanji}`,
          meaning || '',
        ].filter(Boolean)
        if (lines.length) await reactionReply(chatId, messageId, lines.join(' '))
        return
      }
      const readings = await readingsFor(kanji)
      const [on, kun] = readings ?? ['', '']
      const primary = kataToHira(String(on || '').split('・')[0].trim())
        || String(kun || '').split('・')[0].replace(/[()]/g, '').trim()
      const lines: string[] = []
      if (primary) lines.push(`${kanji} reads ${primary}.`)
      const readingBits: string[] = []
      if (on) readingBits.push(`ON ${on}`)
      if (kun) readingBits.push(`KUN ${kun}`)
      if (readingBits.length) lines.push(readingBits.join(' · '))
      const hook = await hookFor(kanji)
      if (hook) lines.push(hook)
      const key = await soundKeyFor(kanji)
      if (key) lines.push(`Sound family: ${key.part} reads ${key.reading}. Family: ${key.members}`)
      const note = await fieldNoteFor(kanji)
      let words = await cardWordsFor(kanji)
      if (!words.length) {
        const glossBook = DECK_GLOSS as Record<string, { reading: string; meaning: string }>
        for (const [word, g] of Object.entries(glossBook)) {
          if (word.length >= 2 && word.includes(kanji)) {
            words = [[word, g.reading, g.meaning]]
            break
          }
        }
      }
      const buildLines = (wordCount: number): string[] => {
        const out = [...lines]
        if (words.length) {
          out.push('Words you will meet:')
          for (const [w, r, g] of words.slice(0, wordCount)) out.push(`${w} (${r}): ${g}`)
        }
        if (note?.meet) out.push(`Look for it: ${note.meet}`)
        if (note?.see) out.push(note.see)
        if (note?.place) out.push(note.place)
        return out
      }
      let caption = buildLines(4).join('\n')
      if (caption.length > 1000) caption = buildLines(2).join('\n')
      if (caption.length > 1000) caption = buildLines(0).join('\n')
      const url = await cardSignedUrl(kanji, 'answer')
      if (url) {
        const sent = await tg(botToken, 'sendPhoto', {
          chat_id: chatId, photo: url, caption,
          reply_parameters: { message_id: messageId },
        }).catch(() => null) as { ok?: boolean; result?: { message_id?: number } } | null
        const newId = Number(sent?.result?.message_id ?? 0)
        if (sent?.ok && newId) {
          await recordReactionTarget(chatId, newId, 'card', kanji, ownerUserId ?? null)
        }
      } else if (caption) {
        await reactionReply(chatId, messageId, caption)
      }
    }
    const reactionPassageKanji = async (passage: Record<string, unknown>): Promise<string[]> => {
      const fromCandidates: string[] = []
      const cands = Array.isArray(passage.new_word_candidates) ? passage.new_word_candidates : []
      for (const c of cands as Array<Record<string, unknown>>) {
        const w = String(c?.word ?? c?.h ?? '')
        for (const ch of w) {
          if (/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/.test(ch)) fromCandidates.push(ch)
        }
      }
      let pool = fromCandidates
      if (!pool.length) {
        pool = [...String(passage.text ?? '')]
          .filter((ch) => /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/.test(ch))
      }
      return [...new Set(pool)].filter((k) => !BASIC_KANJI.has(k)).slice(0, 4)
    }


    // ---------- Koe, the tutor, on Telegram (issue #86) ----------
    // The app tutor's other door: a linked learner who writes
    // words here gets Koe herself, pitched by the same state
    // document the app reads (call name, level basis, queue,
    // due cards, the last passage, the week's reaction
    // signals), with the thread kept in that document. Her
    // replies carry the doors as inline buttons and are
    // reaction targets themselves (kind 'tutor', migration
    // 00038): a reaction on an answer is a follow-up turn.
    const TUTOR_PERSONA = [
      'You are Koe, the Sensei of Yonde, talking with one learner in a private Telegram chat. You speak in your own voice: warm, unhurried, quietly expectant, never scolding. Behind you works a fleet: Saki plans the daily session, Nao fixes slips, Tsuku makes fitted reading passages, Hori mines real documents, Michi writes the weekly letter.',
      'Teach Japanese across JLPT N5 to N1 and beyond, BJT, kanji, grammar, reading and listening. Answer in plain text only: no markdown, no bold, no tables. Keep answers concise, two to four short paragraphs at most. When you explain grammar, vocabulary or keigo, give at least one Japanese example sentence with romaji and a natural English translation. Pitch everything by the learner context below; do not recite it back verbatim. If the learner makes a mistake, correct it gently and ask one short follow-up. One question at a time.',
    ].join('\n')

    const tutorKeyboard = () => ({
      inline_keyboard: [[
        { text: 'A fitted passage', callback_data: 'tutor:passage' },
        { text: 'A kanji card', callback_data: 'tutor:card' },
        { text: 'Start listening', callback_data: 'tutor:listen' },
      ]],
    })

    const saveStateDoc = async (userId: string, state: Record<string, unknown>) => {
      await supabaseAdmin.from('learner_state')
        .upsert({ user_id: userId, state, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
    }

    // The name rules, identical to the app tutor's
    // (src/lib/tutorActions.js nameFromMessage).
    const tutorNameFromText = (text: string, awaiting: boolean): string | null => {
      const src = String(text || '').trim()
      if (!src || src.includes('\n')) return null
      const clean = (raw: string) => {
        const name = raw.trim().replace(/[。.!！]+$/, '').trim().slice(0, 40)
        return name && !/[?？]/.test(name) ? name : null
      }
      const explicit = src.match(/^(?:please\s+)?call me\s+(.+)$/i)
        || src.match(/^my name is\s+(.+)$/i)
        || src.match(/^(?:change|set) my name to\s+(.+)$/i)
      if (explicit) return clean(explicit[1])
      if (awaiting && src.length <= 40 && src.split(/\s+/).length <= 4 && !/[?？]/.test(src)) return clean(src)
      return null
    }

    const tutorContextBot = async (
      link: { user_id: string; chat_id: number | string; declared_band?: string | null; declared_at?: string | null },
      state: Record<string, unknown>,
    ): Promise<string> => {
      const lines: string[] = []
      const callName = state.callName as { name?: string } | undefined
      if (callName?.name) lines.push(`The learner's name is ${callName.name}. Address them by it, naturally.`)
      const { band, bandSource } = knownFor(state, declaredOf(link))
      if (band) lines.push(`Level basis: ${band} (${bandSource === 'diagnosis' ? 'from their checkup' : 'declared by the learner'}).`)
      const queue = Array.isArray(state.queue) ? (state.queue as Array<Record<string, unknown>>) : []
      if (queue.length) {
        const now = Date.now()
        const due = queue.filter((i) => {
          const f = i.fsrs as { due?: string } | undefined
          return f?.due && new Date(f.due).getTime() <= now
        }).length
        lines.push(`Review queue: ${queue.length} cards, ${due} due now.`)
      }
      const { data: dueCards } = await supabaseAdmin.from('kanji_cards')
        .select('kanji').eq('user_id', link.user_id)
        .lt('sends', CARD_ECHO_HOURS.length).lte('next_due_at', new Date().toISOString()).limit(50)
      if (dueCards?.length) lines.push(`Kanji cards due now: ${dueCards.length}.`)
      const { data: sent } = await supabaseAdmin.from('metrics_events')
        .select('payload, created_at').eq('user_id', link.user_id).eq('type', 'passage_sent')
        .order('created_at', { ascending: false }).limit(1)
      const pid = (sent?.[0]?.payload as { passageId?: string } | undefined)?.passageId
      if (pid) {
        const { data: passage } = await supabaseAdmin.from('reading_passages')
          .select('topic, text').eq('id', pid).maybeSingle()
        if (passage) {
          lines.push(`The last passage you served them: topic ${String(passage.topic ?? '')}. It begins: ${String(passage.text ?? '').slice(0, 220)}`)
        }
      }
      const weekAgo = new Date(Date.now() - 7 * 24 * 3600_000).toISOString()
      const { data: reacts } = await supabaseAdmin.from('reaction_actions')
        .select('emoji').eq('user_id', Number(link.chat_id)).gte('created_at', weekAgo).limit(60)
      if (reacts?.length) {
        const counts = new Map<string, number>()
        for (const r of reacts) counts.set(String(r.emoji), (counts.get(String(r.emoji)) ?? 0) + 1)
        const summary = [...counts.entries()].map(([e, n]) => `${e} x${n}`).join(', ')
        lines.push(`Their reaction signals this week: ${summary}. What they heart, they want to keep; fire means more like this; a thumbs down means too hard, so step down.`)
      }
      return lines.join('\n')
    }

    const tutorDraft = async (messages: Array<{ role: string; content: string }>): Promise<string | null> => {
      const key = Deno.env.get('OPENROUTER_API_KEY') ?? ''
      if (!key) return null
      for (const model of await genModelsLive()) {
        const ctrl = new AbortController()
        const timer = setTimeout(() => ctrl.abort(), 25000)
        try {
          const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
            method: 'POST',
            signal: ctrl.signal,
            headers: {
              'Authorization': `Bearer ${key}`,
              'Content-Type': 'application/json',
              'HTTP-Referer': Deno.env.get('APP_URL') ?? 'https://yonde.app',
              'X-Title': 'Yonde',
            },
            body: JSON.stringify({ model, messages, temperature: 0.6, max_tokens: 700 }),
          })
          clearTimeout(timer)
          if (!res.ok) continue
          const data = await res.json().catch(() => null)
          const { text } = extractContent(data)
          if (text) return text.trim()
        } catch { clearTimeout(timer) }
      }
      return null
    }

    // One tutor turn. Returns false when no model answered,
    // so the caller can fall back to the old context reply.
    const koeTutorTurn = async (
      chatId: number,
      link: { user_id: string; chat_id: number | string; declared_band?: string | null; declared_at?: string | null },
      userText: string,
    ): Promise<boolean> => {
      const row = await loadState(link.user_id)
      const state = (row?.state ?? {}) as Record<string, unknown>
      const context = await tutorContextBot(link, state)
      const history = Array.isArray(state.tutorHistory)
        ? (state.tutorHistory as Array<{ r: string; t: string }>).filter((h) => h && typeof h.t === 'string').slice(-8)
        : []
      const messages = [
        { role: 'system', content: context ? `${TUTOR_PERSONA}\n\nLearner context:\n${context}` : TUTOR_PERSONA },
        ...history.map((h) => ({ role: h.r === 'a' ? 'assistant' : 'user', content: h.t })),
        { role: 'user', content: userText },
      ]
      const answer = await tutorDraft(messages)
      if (!answer) return false
      const callName = state.callName as { name?: string } | undefined
      let finalText = answer
      if (!callName?.name && state.tutorNameAsked !== true) {
        // Asked once, ever (the bot never nags): the flag
        // rides the state document, and an unanswered ask
        // simply stays open for a later short reply.
        finalText = `${answer}\n\nAnd one thing before we go further: how should I call you?`
        state.tutorAwaitingName = true
        state.tutorNameAsked = true
      }
      const sent = await sendMessage(botToken, chatId, esc(finalText), { reply_markup: tutorKeyboard() }) as { result?: { message_id?: number } } | null
      const mid = sent?.result?.message_id
      if (mid) await recordReactionTarget(chatId, mid, 'tutor', 'koe', link.user_id)
      state.tutorHistory = [...history, { r: 'u', t: userText }, { r: 'a', t: answer }].slice(-8)
      await saveStateDoc(link.user_id, state)
      return true
    }

    // Reply-to-ask (owner, 2027-01-02): asking Koe while
    // replying to a message carries WHAT is being asked
    // about — /koe on a quoted card is "explain this" with
    // the card attached. reaction_targets already knows
    // what each bot message is; anything else falls back to
    // the quoted text itself.
    const replyContextFor = async (
      chatId: number,
      msg: Record<string, unknown>,
    ): Promise<string | null> => {
      const rep = msg.reply_to_message as Record<string, unknown> | undefined
      if (!rep) return null
      const repId = Number(rep.message_id ?? 0)
      if (repId) {
        const { data: target } = await supabaseAdmin.from('reaction_targets')
          .select('kind, ref').eq('chat_id', chatId).eq('message_id', repId).maybeSingle()
        if (target?.kind === 'card' && target.ref) {
          const ref = String(target.ref)
          if (isWordCard(ref)) {
            const { data: card } = await supabaseAdmin.from('kanji_cards')
              .select('reading, meaning').eq('kanji', ref).not('reading', 'is', null).limit(1).maybeSingle()
            const gloss = (DECK_GLOSS as Record<string, { reading?: string; meaning?: string }>)[ref]
            const reading = String(card?.reading ?? gloss?.reading ?? '')
            const meaning = String(card?.meaning ?? gloss?.meaning ?? '')
            return `[The learner is asking about their word card ${ref}${reading ? `, which reads ${kataToHira(reading)}` : ''}${meaning ? `, meaning "${meaning}"` : ''}]`
          }
          const readings = await readingsFor(ref)
          const primary = readings
            ? kataToHira(String(readings[0] || '').split('・')[0].trim())
              || String(readings[1] || '').split('・')[0].replace(/[()]/g, '').trim()
            : ''
          return `[The learner is asking about their kanji card ${ref}${primary ? `, which reads ${primary}` : ''}]`
        }
        if (target?.kind === 'passage' && target.ref) {
          const { data: passage } = await supabaseAdmin.from('reading_passages')
            .select('topic, text').eq('id', String(target.ref)).maybeSingle()
          if (passage) {
            return `[The learner is asking about the reading passage "${String(passage.topic ?? '')}", which begins: ${String(passage.text ?? '').slice(0, 200)}]`
          }
        }
      }
      const quoted = String(rep.text ?? rep.caption ?? '').trim()
      if (quoted) return `[The learner is replying to: "${quoted.slice(0, 300)}"]`
      return null
    }

    // Free text and /koe share this door: the name capture
    // runs first (an awaited short reply, or 'call me X' at
    // any time), then the tutor turn itself. contextPrefix is
    // invisible reply context — it never touches the name
    // capture, which reads the learner's own words alone.
    const handleTutorText = async (
      chatId: number,
      link: { user_id: string; chat_id: number | string; declared_band?: string | null; declared_at?: string | null },
      text: string,
      contextPrefix = '',
    ): Promise<boolean> => {
      const row = await loadState(link.user_id)
      const state = (row?.state ?? {}) as Record<string, unknown>
      const captured = tutorNameFromText(text, state.tutorAwaitingName === true)
      if (captured) {
        state.callName = { name: captured, at: new Date().toISOString() }
        delete state.tutorAwaitingName
        await saveStateDoc(link.user_id, state)
        await sendMessage(botToken, chatId, esc(`${captured}. I like it, ${captured}. Now, what shall we work on?`), { reply_markup: tutorKeyboard() })
        return true
      }
      return koeTutorTurn(chatId, link, contextPrefix ? `${contextPrefix}\n${text}` : text)
    }

    const handleTutorCallback = async (cb: Record<string, unknown>) => {
      const chat = (cb.message as Record<string, unknown> | undefined)?.chat as Record<string, unknown> | undefined
      const chatId = Number(chat?.id ?? 0)
      if (cb.id) await tg(botToken, 'answerCallbackQuery', { callback_query_id: String(cb.id), text: '' }).catch(() => null)
      if (!chatId) return
      const data = String(cb.data ?? '')
      if (data === 'tutor:ground') {
        const from = (cb.from ?? {}) as Record<string, unknown>
        await startGroupRound(chatId, from)
        return
      }
      const link = await linkByChat(chatId)
      if (!link) return
      if (data === 'tutor:passage') {
        await handleRead(chatId, { interactive: true })
      } else if (data === 'tutor:card') {
        const { data: rows } = await supabaseAdmin.from('kanji_cards')
          .select('user_id, kanji, sends, first_seen_at, reading, meaning')
          .eq('user_id', link.user_id)
          .lt('sends', CARD_ECHO_HOURS.length)
          .order('next_due_at', { ascending: true }).limit(1)
        const row = (rows?.[0] ?? null) as CardRow | null
        if (row) {
          const status = await startCardQuiz(chatId, [row], '', true)
          if (status === 'queued') {
            await sendMessage(botToken, chatId, 'Drawing your next card now. It arrives here in a few seconds.')
          }
        } else {
          await sendMessage(botToken, chatId, 'No cards are waiting right now. New ones join your deck as passages introduce new kanji.')
        }
      } else if (data === 'tutor:listen') {
        const lang = await langForLink(link)
        const existing = await ambientSessionByChat(chatId)
        const day = ambientDay()
        if (existing && existing.day === day && existing.card_message_id) {
          await sendMessage(botToken, chatId, bt(lang, 'ambient.alreadyOpen'))
          return
        }
        await supabaseAdmin.from('ambient_sessions')
          .upsert({ chat_id: chatId, user_id: link.user_id, card_message_id: null, day, opened_at: new Date().toISOString() }, { onConflict: 'chat_id' })
        const fresh = await ambientSessionByChat(chatId)
        if (fresh) await refreshAmbientCard(chatId, fresh, link, lang)
        await logEvent(link.user_id, 'ambient_session_opened', { day, via: 'tutor' })
      }
    }


    // ---------- Koe in groups (issue #91) ----------
    // One picture of everyone: members are the telegram
    // ids this group has seen score or react (the coach's
    // own membership rule); linked members are visible
    // (name, level and basis, coach stage), the rest are
    // honestly board scores only. The shared level is the
    // band the most linked members sit on, ties going to
    // the lower band, so what the group is served leaves
    // nobody behind.
    const GROUP_PERSONA = [
      'You are Koe, the Sensei of Yonde, speaking to a Japanese study group in a Telegram group chat. You hold a picture of every member (context below): their name, their level and how it was earned, and what their work says they are ready for.',
      'Plain text only, no markdown. Warm, brief, two or three short paragraphs at most. Address members by name. Pitch to the shared level: name what the group practices together, and one thing the stronger members can do to lift the others. One question at a time. Never recite the context back as a list; the facts travel with your message separately.',
    ].join('\n')

    type GroupMember = {
      tgId: number; name: string; linked: boolean; userId: string | null
      band: string | null; bandSource: string | null; stage: string | null
    }

    const groupSharedPicture = async (chatId: number): Promise<{ members: GroupMember[]; shared: string | null }> => {
      const memberIds = new Set<number>()
      const nameById = new Map<number, string>()
      const { data: scoreRows } = await supabaseAdmin.from('group_scores')
        .select('user_id, display_name').eq('chat_id', chatId)
      for (const r of scoreRows ?? []) {
        const row = r as Record<string, unknown>
        memberIds.add(Number(row.user_id))
        if (row.display_name) nameById.set(Number(row.user_id), String(row.display_name))
      }
      const { data: reactRows } = await supabaseAdmin.from('reaction_actions')
        .select('user_id').eq('chat_id', chatId)
      for (const r of reactRows ?? []) memberIds.add(Number((r as Record<string, unknown>).user_id))
      const members: GroupMember[] = []
      for (const tgId of memberIds) {
        const link = await linkByChat(tgId) as { user_id: string; username?: string | null; declared_band?: string | null; declared_at?: string | null } | null
        if (!link) {
          members.push({ tgId, name: nameById.get(tgId) || 'A member', linked: false, userId: null, band: null, bandSource: null, stage: null })
          continue
        }
        const row = await loadState(link.user_id)
        const state = (row?.state ?? {}) as Record<string, unknown>
        const { band, bandSource } = knownFor(state, declaredOf(link))
        const callName = (state.callName as { name?: string } | undefined)?.name ?? null
        let stage: string | null = null
        try {
          const verdict = await judgeMember(link as unknown as Record<string, unknown>)
          stage = verdict.stage || null
        } catch { /* the stage is a bonus, never a gate */ }
        members.push({
          tgId,
          name: callName || nameById.get(tgId) || (link.username ? `@${link.username}` : 'A member'),
          linked: true, userId: link.user_id, band, bandSource, stage,
        })
      }
      const counts = new Map<string, number>()
      for (const m of members) if (m.band) counts.set(m.band, (counts.get(m.band) ?? 0) + 1)
      let shared: string | null = null
      if (counts.size) {
        shared = [...counts.entries()]
          .sort((a, b) => (b[1] - a[1]) || (BANDS.indexOf(a[0]) - BANDS.indexOf(b[0])))[0][0]
      }
      return { members, shared }
    }

    const groupFactLines = (picture: { members: GroupMember[]; shared: string | null }): string[] => {
      const lines: string[] = []
      for (const m of picture.members) {
        if (!m.linked) {
          lines.push(`${m.name}: on the board, not linked yet, so their level is theirs to share.`)
        } else {
          const level = m.band ? `${m.band} (${m.bandSource === 'diagnosis' ? 'checkup' : 'declared'})` : 'no level yet'
          const stageLine = m.stage === 'mock' ? ' The work says ready for a first mock.'
            : m.stage === 'full' ? ' Passed a mock; a full paper is next.'
            : m.stage === 'proof' ? ' Has passed a full sealed paper.'
            : ''
          lines.push(`${m.name}: ${level}.${stageLine}`)
        }
      }
      if (picture.shared) {
        lines.push(`Shared level: ${picture.shared}. Rounds here draw from that shelf, so nobody is left behind.`)
      }
      return lines
    }

    const handleGroupKoeBrief = async (chatId: number) => {
      const picture = await groupSharedPicture(chatId)
      const facts = groupFactLines(picture)
      if (!facts.length) {
        await sendMessage(botToken, chatId, 'Koe here. I cannot see anyone yet: play a round or react to a card, and link your accounts in a private chat with me, and I will hold the whole group\'s picture.')
        return
      }
      const context = facts.join('\n')
      const koeLine = await tutorDraft([
        { role: 'system', content: `${GROUP_PERSONA}\n\nGroup picture:\n${context}` },
        { role: 'user', content: 'Give the group its brief: where everyone stands, what we practice together at our shared level, and the one next step you recommend.' },
      ])
      const head = '<b>The group, as I see it</b>'
      const body = facts.map((f) => esc(f)).join('\n')
      const text = koeLine ? `${head}\n${body}\n\n${esc(koeLine)}` : `${head}\n${body}`
      await sendMessage(botToken, chatId, text, {
        reply_markup: { inline_keyboard: [[{ text: 'Start a round at our level', callback_data: 'tutor:ground' }]] },
      })
    }

    const handleGroupKoeText = async (chatId: number, askerName: string, question: string, messageId: number) => {
      const picture = await groupSharedPicture(chatId)
      const facts = groupFactLines(picture)
      const answer = await tutorDraft([
        { role: 'system', content: `${GROUP_PERSONA}\n\nGroup picture:\n${facts.join('\n') || 'No member picture yet.'}` },
        { role: 'user', content: `${askerName} asks the group: ${question}` },
      ])
      if (answer) {
        await sendMessage(botToken, chatId, esc(answer), messageId ? { reply_parameters: { message_id: messageId } } : {})
      } else if (facts.length) {
        await sendMessage(botToken, chatId, `<b>The group, as I see it</b>\n${facts.map((f) => esc(f)).join('\n')}`)
      }
    }

    const handleReaction = async (mr: Record<string, unknown>) => {
      const chat = (mr.chat ?? {}) as Record<string, unknown>
      const chatId = Number(chat.id ?? 0)
      const chatType = String(chat.type ?? '')
      const isGroup = chatType === 'group' || chatType === 'supergroup'
      const messageId = Number(mr.message_id ?? 0)
      const user = (mr.user ?? {}) as Record<string, unknown>
      const telegramId = Number(user.id ?? 0)
      if (!chatId || !messageId || !telegramId) return
      const name = String(user.first_name ?? user.username ?? 'Learner')
      const added = emojiSetOf(mr.new_reaction)
      const removed = emojiSetOf(mr.old_reaction)
      for (const e of added) if (removed.has(e)) removed.delete(e)
      for (const e of [...removed]) if (added.has(e)) added.delete(e)
      const scoreRemoved = [...removed].filter((e) => e in REACTION_SCORE)
      const actAdded = [...added].filter((e) => REACTION_KNOWN.includes(e))
      if (!scoreRemoved.length && !actAdded.length) return
      const { data: target } = await supabaseAdmin.from('reaction_targets')
        .select('kind, ref, owner_user_id')
        .eq('chat_id', chatId).eq('message_id', messageId).maybeSingle()
      if (!target) return

      // Removals: reverse only the score, silently.
      for (const emoji of scoreRemoved) {
        const { data: action } = await supabaseAdmin.from('reaction_actions')
          .select('applied').eq('chat_id', chatId).eq('message_id', messageId)
          .eq('user_id', telegramId).eq('emoji', emoji).maybeSingle()
        if (!action?.applied) continue
        await supabaseAdmin.from('reaction_actions')
          .update({ applied: false }).eq('chat_id', chatId).eq('message_id', messageId)
          .eq('user_id', telegramId).eq('emoji', emoji)
        await addGroupReactionScore(chatId, telegramId, name, -REACTION_SCORE[emoji])
      }
      if (!actAdded.length) return

      const { data: reactorLink } = await supabaseAdmin.from('telegram_links')
        .select('user_id, chat_id, username, declared_band, declared_at, fit_step, last_good_step, comfy_streak')
        .eq('chat_id', telegramId).maybeSingle()
      const reactorId: string | null = reactorLink?.user_id ?? null

      for (const emoji of actAdded) {
        // Claim first: the unique row is the once-only
        // guarantee. A conflict means this person already
        // acted with this emoji on this message.
        const { error: claimError } = await supabaseAdmin.from('reaction_actions')
          .insert({ chat_id: chatId, message_id: messageId, user_id: telegramId, emoji, applied: true })
        if (claimError) continue
        // The visible receipt (owner, 2026-12-23: "I
        // reacted but I don't see anything"). The silent
        // reactions (heart, 100, thumbs up) do real work
        // with no reply by design; in a group the board
        // shows it, but a private chat has no board, so
        // the bot answers with its own robot reaction on
        // the same message: counted, seen, no new message.
        // The receipt is the Yonde icon (custom emoji,
        // wired 2026-12-23), the robot its fallback.
        // One receipt everywhere: the systems are the
        // same solo and in a group, so the feedback is.
        if (['❤', '💯', '👍'].includes(emoji)) {
          // The receipt wears the Yonde icon itself: the
          // custom emoji id from the owner's YondeIcon
          // pack, read by the bot through /iconpack
          // (2026-12-23). If Telegram refuses the custom
          // emoji, the robot answers instead, so a counted
          // reaction is never left unmarked.
          const receipt = await tg(botToken, 'setMessageReaction', {
            chat_id: chatId, message_id: messageId,
            reaction: [{ type: 'custom_emoji', custom_emoji_id: '5861754666747962727' }],
          }).catch(() => null) as { ok?: boolean } | null
          if (!receipt?.ok) {
            await tg(botToken, 'setMessageReaction', {
              chat_id: chatId, message_id: messageId,
              reaction: [{ type: 'emoji', emoji: '👀' }],
            }).catch(() => null)
          }
        }
        try {
          if (emoji in REACTION_SCORE) {
            // One system, solo and group alike (owner,
            // 2026-12-23: "Needs to be similar"). Reaction
            // points land on the chat's board wherever the
            // chat is: shared in a group, personal in a
            // private chat, same table, same /score.
            await addGroupReactionScore(chatId, telegramId, name, REACTION_SCORE[emoji])
            if (emoji === '❤') {
              // Hero heart, silent: the reaction itself is
              // the feedback, a reply would spam the chat
              // on the most common gesture there is. Got
              // it is logged, and the keep lands in the
              // reactor's own queue, in groups too.
              if (reactorId && target.kind === 'card') {
                const row = await cardRowFor(reactorId, target.ref)
                if (row) {
                  await logEvent(reactorId, 'kanji_card_sent', {
                    kanji: target.ref, action: 'reaction-got', send: row.sends,
                  })
                }
                await registerKanjiCards(reactorId, [target.ref])
              } else if (reactorId && target.kind === 'round') {
                const { data: round } = await supabaseAdmin.from('group_quiz_rounds')
                  .select('kanji').eq('id', target.ref).maybeSingle()
                if (round) await registerKanjiCards(reactorId, [String(round.kanji)])
              } else if (reactorId && target.kind === 'passage') {
                await logEvent(reactorId, 'passage_completed', {
                  passageId: target.ref, via: 'reaction', emoji,
                })
                const { data: passage } = await supabaseAdmin.from('reading_passages')
                  .select('id, band, topic, text, tokens, new_word_candidates, grammar')
                  .eq('id', target.ref).maybeSingle()
                if (passage) {
                  const keep = await reactionPassageKanji(passage as Record<string, unknown>)
                  if (keep.length) await registerKanjiCards(reactorId, keep)
                }
              }
            } else if (reactorId && target.kind === 'card') {
              const row = await cardRowFor(reactorId, target.ref)
              {
                // Fully got it on a card counts like a
                // correct answer: a pending quiz resolves
                // through the grading path itself; on an
                // answer face the send already advanced
                // the step, so the claim is logged.
                const quiz = await loadCardQuiz(reactorId)
                const readings = await readingsFor(target.ref)
                if (quiz && quiz.current === target.ref && quiz.messageId === messageId && readings) {
                  await resolveCardQuestion(chatId, reactorId, quiz, String(readings[0]).split('・')[0])
                } else if (row) {
                  await logEvent(reactorId, 'kanji_card_sent', {
                    kanji: target.ref, action: 'reaction-mastered', send: row.sends,
                  })
                }
              }
            } else if (reactorId && target.kind === 'passage') {
              await logEvent(reactorId, 'passage_completed', {
                passageId: target.ref, via: 'reaction', emoji,
              })
            }
            continue
          }

          if (target.kind === 'tutor') {
            // A reaction on one of Koe's answers is a
            // follow-up turn (issue #86): explain simpler,
            // more like this, or that missed, put
            // differently. The score emojis were already
            // handled above; 👍 is a light mark here too.
            if (reactorId && ['🤔', '🔥', '👎'].includes(emoji)) {
              const link = await linkByChat(chatId)
              if (link) {
                const instruction = emoji === '🤔'
                  ? '[The learner reacted with a thinking face to your last answer] Explain the same thing again, more simply, with one concrete example. Keep it short.'
                  : emoji === '🔥'
                    ? '[The learner reacted with fire to your last answer] More like that: give another example and one more short practice item in the same vein.'
                    : '[The learner reacted with a thumbs down to your last answer] That answer missed. Answer their last question again, differently and more concretely, and keep it short.'
                await koeTutorTurn(chatId, link as { user_id: string; chat_id: number | string; declared_band?: string | null; declared_at?: string | null }, instruction)
              }
            }
            continue
          }

          if (target.kind === 'card' || target.kind === 'round') {
            let kanji = target.ref
            if (target.kind === 'round') {
              const { data: round } = await supabaseAdmin.from('group_quiz_rounds')
                .select('kanji').eq('id', target.ref).maybeSingle()
              if (!round) continue
              kanji = String(round.kanji)
            }
            if (emoji === '🤔') {
              await explainCardReaction(chatId, messageId, kanji, target.owner_user_id)
            } else if (emoji === '👍') {
              // The light mark (owner, 2026-12-23): seen,
              // still working on it. No points, no keep,
              // no reply; a personal read receipt only.
              if (reactorId) {
                const row = await cardRowFor(reactorId, kanji)
                if (row) {
                  await logEvent(reactorId, 'kanji_card_sent', {
                    kanji, action: 'reaction-seen', send: row.sends,
                  })
                }
              }
            } else if (emoji === '🔥') {
              const key = await soundKeyFor(kanji)
              const member = key ? [...key.members].find((k) => k !== kanji) : undefined
              if (isGroup) {
                if (member) await startGroupRound(chatId, user, member)
              } else if (reactorId) {
                if (member) {
                  await registerKanjiCards(reactorId, [member])
                  const memberRow = await cardRowFor(reactorId, member)
                  if (memberRow) await sendReactionCard(chatId, messageId, memberRow)
                } else {
                  const { data: due } = await supabaseAdmin.from('kanji_cards')
                    .select('user_id, kanji, sends, first_seen_at, reading, meaning')
                    .eq('user_id', reactorId).neq('kanji', kanji)
                    .lt('sends', CARD_ECHO_HOURS.length)
                    .order('next_due_at', { ascending: true }).limit(1)
                  const dueRow = (due?.[0] ?? null) as CardRow | null
                  if (dueRow) await sendReactionCard(chatId, messageId, dueRow)
                }
              }
            } else if (emoji === '👎') {
              if (reactorId) {
                const row = await cardRowFor(reactorId, kanji)
                if (row) {
                  await supabaseAdmin.from('kanji_cards')
                    .update({
                      sends: Math.max(0, row.sends - 1),
                      next_due_at: new Date(Date.now() + 3 * 3600_000).toISOString(),
                    })
                    .eq('user_id', reactorId).eq('kanji', kanji)
                  await logEvent(reactorId, 'kanji_card_sent', {
                    kanji, action: 'reaction-forgot', send: row.sends,
                  })
                  await reactionReply(chatId, messageId,
                    'Noted. It comes back sooner, so it can land.')
                }
              }
            }
            continue
          }

          if (target.kind === 'passage') {
            const { data: passage } = await supabaseAdmin.from('reading_passages')
              .select('id, band, topic, text, tokens, new_word_candidates, grammar')
              .eq('id', target.ref).maybeSingle()
            if (!passage) continue
            const prow = passage as Record<string, unknown>
            if (emoji === '🤔') {
              const g = prow.grammar as { pattern?: string; level?: string; meaning?: string; example?: string } | null
              if (g?.pattern) {
                const lines = [
                  `<b>Grammar · ${esc(String(g.level ?? ''))} ${esc(String(g.pattern))}</b>`,
                  esc(String(g.meaning ?? '')),
                  ...(g.example ? [esc(String(g.example))] : []),
                ]
                const replyId = await reactionReply(chatId, messageId, lines.filter(Boolean).join('\n'))
                if (replyId) {
                  await recordReactionTarget(chatId, replyId, 'passage', target.ref, target.owner_user_id)
                }
              } else {
                const glossBook = DECK_GLOSS as Record<string, { reading: string; meaning: string }>
                const readings = kanjiReadings(
                  Array.isArray(prow.tokens) ? prow.tokens : [],
                  (h: string) => glossBook[h]?.reading,
                  (h: string) => glossBook[h]?.meaning,
                  (w: string) => {
                    const d = glossBook[w]
                    if (d) return d
                    const s = (JMDICT_COMPOUNDS as Record<string, [string, string]>)[w]
                    return s ? { reading: s[0], meaning: s[1] } : null
                  },
                  (w: string) => (JMDICT_READINGS_ALT as Record<string, string[]>)[w],
                )
                if (readings.length) {
                  const lines = readings.slice(0, 6).map((r) =>
                    `${esc(r.word)} （<b>${esc(r.reading)}</b>）${r.meaning ? ` · ${esc(r.meaning)}` : ''}`)
                  const replyId = await reactionReply(chatId, messageId,
                    ['The words in this one:', ...lines].join('\n'))
                  if (replyId) {
                    await recordReactionTarget(chatId, replyId, 'passage', target.ref, target.owner_user_id)
                  }
                } else {
                  await reactionReply(chatId, messageId,
                    'This passage carries no tagged grammar point yet. Its words are in the readings block under the passage.')
                }
              }
            } else if (emoji === '🔥') {
              const keep = await reactionPassageKanji(prow)
              const first = keep[0]
              if (first && reactorId) {
                await registerKanjiCards(reactorId, [first])
                const row = await cardRowFor(reactorId, first)
                if (row) await sendReactionCard(chatId, messageId, row)
              } else if (first && isGroup) {
                await startGroupRound(chatId, user, first)
              }
            } else if (emoji === '👎') {
              if (!isGroup && reactorId && reactorLink) {
                // The overshoot protocol in one reaction:
                // the fit steps back to the last good step,
                // then an easier passage is served here.
                const paceRow = await loadState(reactorId)
                const paceState = (paceRow?.state ?? {}) as Record<string, unknown>
                const { pace } = knownFor(paceState, declaredOf(reactorLink))
                const comfyTarget = pace === 'foundations' ? FOUNDATIONS_COMFY_TARGET : undefined
                const after = applyFeedback(
                  {
                    fit_step: reactorLink.fit_step ?? 0,
                    last_good_step: reactorLink.last_good_step ?? 0,
                    comfy_streak: reactorLink.comfy_streak ?? 0,
                  },
                  'hard',
                  comfyTarget,
                )
                await supabaseAdmin.from('telegram_links')
                  .update({
                    fit_step: after.fit_step,
                    last_good_step: after.last_good_step,
                    comfy_streak: after.comfy_streak,
                  })
                  .eq('user_id', reactorId)
                await logEvent(reactorId, 'reading_feedback', {
                  kind: 'hard', passageId: target.ref, via: 'reaction',
                })
                const lang = await langForUser(reactorId)
                await reactionReply(chatId, messageId,
                  'Noted. The fit steps back, and the next one comes at the level that last felt right.')
                await handleRead(chatId, { lang })
              } else if (isGroup && reactorId) {
                await logEvent(reactorId, 'reading_feedback', {
                  kind: 'hard', passageId: target.ref, via: 'reaction-group',
                })
                await reactionReply(chatId, messageId,
                  'Noted. An easier one is coming to you in your private chat with me.')
                const lang = await langForUser(reactorId)
                await handleRead(telegramId, { lang })
              }
            }
          }
        } catch (err) {
          console.error('reader-bot: reaction action failed', err)
        }
      }
    }

    // ---------- group briefing (owner, 2026-12-23) ----------
    // When Yonde joins a group, one briefing lands so
    // anyone walking in can use it at once: the commands
    // and the reaction language. It posts once per group
    // (claimed in group_briefings) when the bot is added,
    // and again whenever someone asks with /start or
    // /yonde in the group. Pinning is attempted and
    // forgiven: it needs admin rights the bot may not
    // have, and the briefing must land either way.
    // The movement line (owner, 2026-12-25, issue #81):
    // the daily practice the group surfaces already run,
    // named once and used in both places it belongs: the
    // briefing that welcomes a group, and the coach
    // update that closes each day. Against the drift of
    // Japanese as an exam to cram, pass and forget.
    const MOVEMENT_LINE = 'A village that reads together, a little every day.'
    const GROUP_BRIEFING = [
      'Yonde lives here now. Summon your Japanese, together.',
      MOVEMENT_LINE,
      '',
      'Post a kanji card with /card, or start a group round with /quiz. Anyone can answer by tapping a reading. /score shows the board.',
      '',
      'Reactions are answers too:',
      '❤️ Got it and keep it (+1)',
      '💯 Fully got it (+2)',
      '🤔 Explain this one',
      '👍 Seen it, still working on it',
      '🔥 More like this',
      '👎 Too hard for now',
      '',
      'React to any card or passage and Yonde acts on it. Link your account in a private chat with the bot and your keeps and scores follow you into the app.',
      '',
      '/jlpt shows the countdown to exam day. Once a day the count lands here with the board, and when your app work earns it, the coach will tell this group to try a mock exam, then the full paper.',
    ].join('\n')
    // The designed briefing (owner, 2026-12-23): five
    // cards rendered by briefing-render.py in the
    // kanji-card visual language. Delivery is ONE
    // sendMediaGroup album call, never five sends: a
    // group briefing must stay far inside Telegram's
    // per-group send limits, and an album arrives as a
    // single tidy object. The full text rides the hero
    // card's caption, so the briefing still reads for
    // anyone who cannot load images, and the plain text
    // remains the fallback when no card is available.
    // The five cards are served from the site itself
    // (public/briefing/, shipped with the app), the same
    // pattern as the card-readings fetch: no storage
    // upload step, and the files version with the repo.
    const briefingCardUrls = async (): Promise<string[]> => {
      const urls: string[] = []
      for (let i = 1; i <= 5; i++) {
        urls.push(`https://yonde.bleepx.dev/briefing/briefing-${i}.png`)
      }
      return urls
    }
    const deliverBriefing = async (chatId: number): Promise<number> => {
      const urls = await briefingCardUrls()
      if (urls.length === 5) {
        const album = await tg(botToken, 'sendMediaGroup', {
          chat_id: chatId,
          media: urls.map((u, i) => ({
            type: 'photo', media: u,
            ...(i === 0 ? { caption: GROUP_BRIEFING } : {}),
          })),
        }).catch(() => null) as { ok?: boolean; result?: Array<{ message_id?: number }> } | null
        const firstId = Number(album?.result?.[0]?.message_id ?? 0)
        if (album?.ok && firstId) return firstId
        // Album refused: fall through to one-by-one.
      }
      if (urls.length) {
        let firstId = 0
        for (const [i, u] of urls.entries()) {
          const res = await tg(botToken, 'sendPhoto', {
            chat_id: chatId, photo: u,
            ...(i === 0 ? { caption: GROUP_BRIEFING } : {}),
          }).catch(() => null) as { ok?: boolean; result?: { message_id?: number } } | null
          if (res?.ok && !firstId) firstId = Number(res.result?.message_id ?? 0)
        }
        if (firstId) return firstId
      }
      const res = await sendMessage(botToken, chatId, GROUP_BRIEFING) as { result?: { message_id?: number } } | null
      return Number(res?.result?.message_id ?? 0)
    }
    const sendGroupBriefing = async (chatId: number, force = false): Promise<boolean> => {
      if (!force) {
        const { error } = await supabaseAdmin.from('group_briefings')
          .insert({ chat_id: chatId })
        if (error) return false // already briefed, or the claim raced
      }
      const briefId = await deliverBriefing(chatId)
      if (!briefId) {
        if (!force) {
          await supabaseAdmin.from('group_briefings').delete().eq('chat_id', chatId)
        }
        return false
      }
      if (force) {
        await supabaseAdmin.from('group_briefings')
          .upsert({ chat_id: chatId }, { onConflict: 'chat_id', ignoreDuplicates: true })
      }
      // Pinning is the one admin-flavoured ask in this
      // feature, and it is optional by design: without
      // admin rights the pin simply fails, silently, and
      // the briefing still stands.
      await tg(botToken, 'pinChatMessage', {
        chat_id: chatId, message_id: briefId, disable_notification: true,
      }).catch(() => null)
      return true
    }
    let cachedBotId: number | null = null
    const handleMyChatMember = async (mcm: Record<string, unknown>) => {
      const chat = (mcm.chat ?? {}) as Record<string, unknown>
      if (chat.type !== 'group' && chat.type !== 'supergroup') return
      const next = (mcm.new_chat_member ?? {}) as Record<string, unknown>
      const prev = (mcm.old_chat_member ?? {}) as Record<string, unknown>
      if (next.status !== 'member' && next.status !== 'administrator') return
      if (prev.status === 'member' || prev.status === 'administrator') return
      if (!cachedBotId) {
        const me = await tg(botToken, 'getMe', {}) as { result?: { id?: number } } | null
        cachedBotId = Number(me?.result?.id ?? 0) || null
      }
      const joinedUser = (next.user ?? {}) as Record<string, unknown>
      if (!cachedBotId || Number(joinedUser.id ?? 0) !== cachedBotId) return
      await sendGroupBriefing(Number(chat.id))
    }

    // ---------- morning dispatch (R1) ----------
    // Fired by pg_cron (READER_CRON_SECRET header — authorised in
    // the route check above, before the webhook secret is even
    // consulted). Serves every due learner their morning passage
    // through the UNCHANGED read flow: the fitting logic is not
    // forked, the serve is just tagged kind:'morning' and preceded
    // by the greeting (both inside handleRead). Due = inside
    // [morning_time, +30min) in the learner's own tz AND no morning
    // passage already sent on their tz date. Learners without a
    // band basis are skipped SILENTLY — a dispatch must never nag a
    // stranger into declaring a level (§9); their /read asks the
    // question when THEY come.
    // Storage janitor (2026-11-15, process-and-delete): voice
    // artifacts are couriers, not archives. On every dispatch
    // pass, finish any cleanup delivery left behind and clear
    // the terminal states nothing will ever read again:
    //  · passage jobs already 'sent' — remove object + row
    //    (the passage keeps Telegram's file_id);
    //  · tts jobs 'done' for over an hour — their one reader
    //    (the tts-vm request that waited 20s) is long gone,
    //    and the line itself lives on in the content cache;
    //  · jobs 'failed' for over a day — remove object + row;
    //  · jobs stuck 'claimed' for over an hour — the worker
    //    died mid-job; fail them so a future serve re-enqueues
    //    (a stale 'claimed' otherwise counts as live forever).
    // Every step is best-effort and logged, never thrown: the
    // morning serves below matter more than a clean bucket.
    const janitorVoiceStorage = async () => {
      try {
        const hourAgo = new Date(Date.now() - 3600_000).toISOString()
        const dayAgo = new Date(Date.now() - 24 * 3600_000).toISOString()
        const dropJobs = async (rows: Array<Record<string, unknown>>) => {
          for (const row of rows) {
            const path = typeof row.storage_path === 'string' ? row.storage_path : ''
            if (path) await supabaseAdmin.storage.from('voice-cache').remove([path]).catch(() => null)
            await supabaseAdmin.from('voice_jobs').delete().eq('id', String(row.id))
          }
        }
        const { data: sentJobs } = await supabaseAdmin
          .from('voice_jobs').select('id, storage_path').eq('status', 'sent').limit(50)
        if (sentJobs?.length) await dropJobs(sentJobs as Array<Record<string, unknown>>)
        const { data: staleTts } = await supabaseAdmin
          .from('voice_jobs').select('id, storage_path')
          .eq('kind', 'tts').eq('status', 'done').lt('completed_at', hourAgo).limit(50)
        const { data: staleCards } = await supabaseAdmin.from('voice_jobs')
          .select('id')
          .eq('kind', 'card').eq('status', 'done').lt('completed_at', hourAgo).limit(50)
        for (const j of staleCards ?? []) {
          await supabaseAdmin.from('voice_jobs').delete().eq('id', j.id)
          dropped++
        }
        if (staleTts?.length) await dropJobs(staleTts as Array<Record<string, unknown>>)
        const { data: failedJobs } = await supabaseAdmin
          .from('voice_jobs').select('id, storage_path')
          .eq('status', 'failed').lt('created_at', dayAgo).limit(50)
        if (failedJobs?.length) await dropJobs(failedJobs as Array<Record<string, unknown>>)
        await supabaseAdmin
          .from('voice_jobs')
          .update({ status: 'failed', error: 'claim expired (janitor)' })
          .eq('status', 'claimed').lt('claimed_at', hourAgo)
      } catch (err) {
        console.error('reader-bot: voice janitor failed', err)
      }
    }

    // ---------- the group exam coach (issue #75) ----------
    // The owner put Yonde in a group so everyone prepares
    // for the JLPT together (2026-12-23). Three jobs, all
    // reading the same ledger the app writes, so the group
    // and the app can never disagree: the countdown on
    // demand (/jlpt), one group update a day at a random
    // time, and a judge that suggests the next exam step
    // when a linked member's progress earns it.
    const JLPT_EXAM_MS = Date.UTC(2027, 6, 4) // Sunday, July 4, 2027
    const jlptDaysLeft = (): number => {
      const jst = new Date(Date.now() + 9 * 3600_000)
      const today = Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth(), jst.getUTCDate())
      return Math.round((JLPT_EXAM_MS - today) / 86400_000)
    }
    const jlptLine = (): string => {
      const d = jlptDaysLeft()
      if (d > 1) return `${d} days to the JLPT: Sunday, July 4, 2027.`
      if (d === 1) return 'Tomorrow is the JLPT: Sunday, July 4, 2027.'
      if (d === 0) return 'Today is the JLPT. Give it everything.'
      return 'The JLPT was Sunday, July 4, 2027.'
    }
    type CoachStage = { stage: 'mock' | 'full' | 'proof' | null, passages: number, cards: number, level: string | null }
    const judgeMember = async (link: Record<string, unknown>): Promise<CoachStage> => {
      const userId = String(link.user_id)
      const { count: passages } = await supabaseAdmin.from('metrics_events')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId).eq('type', 'passage_completed')
      const { count: cards } = await supabaseAdmin.from('kanji_cards')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId).gte('sends', 10)
      const { count: diagnoses } = await supabaseAdmin.from('metrics_events')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId).eq('type', 'diagnosis_completed')
      const { data: mockRows } = await supabaseAdmin.from('metrics_events')
        .select('payload').eq('user_id', userId).eq('type', 'mock_completed')
      const mocks = (mockRows ?? []).map((r) => (r as Record<string, unknown>).payload as Record<string, unknown>)
      const bandKnown = Boolean(link.declared_band) || (diagnoses ?? 0) > 0
      const proofRow = mocks.find((m) => m?.passed === true && m?.length === 'full' && m?.sealed === true)
      if (proofRow) return { stage: 'proof', passages: passages ?? 0, cards: cards ?? 0, level: String(proofRow.level ?? '') || null }
      const passedMock = mocks.some((m) => m?.passed === true)
      const hasFull = mocks.some((m) => m?.length === 'full')
      if (passedMock && !hasFull) return { stage: 'full', passages: passages ?? 0, cards: cards ?? 0, level: null }
      // The mock bar: a known band, a real reading
      // floor (the exam is mostly reading), and enough
      // combined work that the measurement means
      // something. Combined, because passage completions
      // undercount real reading and cards carry part of
      // the load; a single-channel bar misfires.
      if (mocks.length === 0 && bandKnown && (passages ?? 0) >= 3 && ((passages ?? 0) + (cards ?? 0)) >= 8) {
        return { stage: 'mock', passages: passages ?? 0, cards: cards ?? 0, level: null }
      }
      return { stage: null, passages: passages ?? 0, cards: cards ?? 0, level: null }
    }
    const runGroupUpdates = async (): Promise<void> => {
      const { data: briefed } = await supabaseAdmin.from('group_briefings').select('chat_id')
      const groupIds = [...new Set((briefed ?? []).map((r) => Number((r as Record<string, unknown>).chat_id)).filter((id) => id < 0))]
      if (!groupIds.length) return
      const jst = new Date(Date.now() + 9 * 3600_000)
      const dateStr = jst.toISOString().slice(0, 10)
      const minutesNow = jst.getUTCHours() * 60 + jst.getUTCMinutes()
      for (const chatId of groupIds) {
        // One update a day at a random-feeling time: the
        // minute is deterministic per group and day
        // (09:00 to 21:00 JST), so no schedule state is
        // needed and every dispatch tick agrees on it.
        let h = 0
        const seed = `${chatId}:${dateStr}`
        for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0
        if (minutesNow < 540 + (h % 720)) continue
        const { error: claimErr } = await supabaseAdmin.from('group_updates')
          .insert({ chat_id: chatId, update_on: dateStr })
        if (claimErr) continue // today's update already went out
        const lines: string[] = []
        const stageClaimsMade: Array<{ telegram_id: number, stage: string }> = []
        // The judge: members are the telegram ids this
        // group has seen score or react; only linked
        // members can be judged, because only their app
        // progress is visible.
        const memberIds = new Set<number>()
        const { data: scoreRows } = await supabaseAdmin.from('group_scores')
          .select('user_id, display_name, correct, total').eq('chat_id', chatId)
        const nameById = new Map<number, string>()
        for (const r of scoreRows ?? []) {
          const row = r as Record<string, unknown>
          memberIds.add(Number(row.user_id))
          if (row.display_name) nameById.set(Number(row.user_id), String(row.display_name))
        }
        const { data: reactRows } = await supabaseAdmin.from('reaction_actions')
          .select('user_id').eq('chat_id', chatId)
        for (const r of reactRows ?? []) memberIds.add(Number((r as Record<string, unknown>).user_id))
        for (const tgId of memberIds) {
          const link = await linkByChat(tgId)
          if (!link) continue
          const verdict = await judgeMember(link as Record<string, unknown>)
          if (!verdict.stage) continue
          const { error: stageErr } = await supabaseAdmin.from('group_stage_claims')
            .insert({ chat_id: chatId, telegram_id: tgId, stage: verdict.stage })
          if (stageErr) continue // already suggested, once is the rule
          stageClaimsMade.push({ telegram_id: tgId, stage: verdict.stage })
          const name = nameById.get(tgId) || (link.username ? `@${String(link.username)}` : 'A member')
          if (verdict.stage === 'mock') {
            lines.push(`${name}: the work says ready. ${verdict.passages} passages read and ${verdict.cards} cards finished in the app. Time for a first mock exam in Yonde: a short paper, no stakes, it only measures.`)
          } else if (verdict.stage === 'full') {
            lines.push(`${name} passed a mock. The next step is the full paper: same app, Mock Exam, full length. That is the real rehearsal.`)
          } else {
            lines.push(`${name} passed a full sealed paper${verdict.level ? ` at ${verdict.level}` : ''}. That is proof, and the app profile carries it too.`)
          }
        }
        lines.push(jlptLine())
        const d = jlptDaysLeft()
        if ([100, 50, 30, 14, 7, 3, 2, 1].includes(d)) {
          lines.push('A round number. Mark it with a round: /quiz')
        } else if ((scoreRows ?? []).length) {
          const board = [...(scoreRows ?? [])]
            .map((r) => r as Record<string, unknown>)
            .sort((a, b) => (Number(b.correct) / Math.max(1, Number(b.total))) - (Number(a.correct) / Math.max(1, Number(a.total))))
            .slice(0, 3)
            .map((r, i) => `${i + 1}. ${String(r.display_name ?? 'Learner')} · ${Number(r.correct)}/${Number(r.total)}`)
          lines.push(`The board:\n${board.join('\n')}`)
        } else if (h % 2 === 0) {
          lines.push('One round today keeps the count honest: /quiz starts one, everybody taps.')
        } else {
          lines.push('/card starts a round on one kanji. First correct tap takes the point.')
        }
        lines.push(MOVEMENT_LINE)
        const sent = await sendMessage(botToken, chatId, lines.join('\n\n'))
        if (!sent) {
          // The post never landed: release every claim
          // this run made, so the day and the suggestions
          // are retried whole on a later tick.
          await supabaseAdmin.from('group_updates').delete().eq('chat_id', chatId).eq('update_on', dateStr)
          for (const c of stageClaimsMade) {
            await supabaseAdmin.from('group_stage_claims').delete()
              .eq('chat_id', chatId).eq('telegram_id', c.telegram_id).eq('stage', c.stage)
          }
        }
      }
    }
    const handleDispatch = async () => {
      await janitorVoiceStorage()
      // The group coach rides the same cron pass
      // (issue #75): countdown updates and exam
      // suggestions, fail-open like the voice backstop.
      try { await runGroupUpdates() } catch (err) { console.error('reader-bot: group updates failed', err) }
      // Voice backstop (amendment #6): any job the worker finished
      // whose completion poke never landed — or whose delivery
      // failed — is retried on the cron's regular pass, before the
      // morning serves. A missed callback can delay a voice note;
      // it can never lose one. Delivery failures are logged inside
      // deliverVoiceJob and never break the dispatch itself.
      const { data: doneJobs } = await supabaseAdmin
        .from('voice_jobs')
        .select('id, passage_id, chat_id, status, storage_path')
        .eq('status', 'done')
        .neq('kind', 'card')
        .order('completed_at', { ascending: true })
        .limit(25)
      for (const job of doneJobs ?? []) {
        await deliverVoiceJob(job as Record<string, unknown>)
      }

      const { data: links, error } = await supabaseAdmin
        .from('telegram_links')
        .select('user_id, chat_id, declared_band, declared_at, morning_time, tz')
        .not('chat_id', 'is', null)
      if (error || !links) {
        console.error('reader-bot: dispatch link scan failed')
        return json({ ok: false, due: 0, sent: 0 }, 500)
      }
      let due = 0
      let sent = 0
      for (const link of links) {
        try {
          const chatId = Number(link.chat_id)
          if (!Number.isFinite(chatId)) continue
          // Band basis gate: diagnosis or declared — nothing else
          // is dispatched to. The diagnosis lives in learner_state
          // (resolveBand input); the declared band rides the row.
          const row = await loadState(link.user_id)
          const state = (row?.state ?? {}) as Record<string, unknown>
          const { bandSource } = knownFor(state, declaredOf(link))
          if (bandSource === 'none') continue

          // The learner's local clock, from their tz. Intl does the
          // tz maths; a bad tz string falls back to Asia/Tokyo (the
          // column default) rather than breaking the run.
          const tz = typeof link.tz === 'string' && link.tz ? link.tz : 'Asia/Tokyo'
          let parts: Record<string, string> = {}
          try {
            parts = Object.fromEntries(
              new Intl.DateTimeFormat('en-CA', {
                timeZone: tz, hour12: false,
                year: 'numeric', month: '2-digit', day: '2-digit',
                hour: '2-digit', minute: '2-digit', second: '2-digit',
              }).formatToParts(new Date()).map((p) => [p.type, p.value]),
            )
          } catch {
            parts = {}
          }
          const hh = Number(parts.hour ?? NaN) % 24
          const mm = Number(parts.minute ?? NaN)
          const ss = Number(parts.second ?? 0)
          if (!Number.isFinite(hh) || !Number.isFinite(mm)) continue
          const nowMinutes = hh * 60 + mm + (Number.isFinite(ss) ? ss / 60 : 0)
          const [mh, mmin] = String(link.morning_time ?? '07:30').split(':').map(Number)
          const morningMinutes = (Number.isFinite(mh) ? mh : 7) * 60 + (Number.isFinite(mmin) ? mmin : 30)
          if (!isDispatchDue({ morningMinutes, nowMinutes, sentMorningToday: false })) continue

          // Already served this morning (their tz date)? The window
          // check above can't know — the events can. "Today" for
          // the learner begins at their local midnight, which is
          // `now - nowMinutes` in real time.
          const dayStartUtc = new Date(Date.now() - nowMinutes * 60000).toISOString()
          const { data: morningRows } = await supabaseAdmin
            .from('metrics_events')
            .select('id')
            .eq('user_id', link.user_id)
            .eq('type', 'passage_sent')
            .eq('payload->>kind', 'morning')
            .gte('created_at', dayStartUtc)
            .limit(1)
          if (!isDispatchDue({ morningMinutes, nowMinutes, sentMorningToday: !!morningRows && morningRows.length > 0 })) continue

          due++
          // The serve reports its own outcome (integration audit):
          // log it per due learner, so a morning that sent nothing
          // names its reason in metrics (dispatch_outcome) instead
          // of collapsing into a silent {due:1, sent:0}. Served
          // still means a morning-tagged passage_sent exists now
          // that did not before — the outcome and the event agree
          // by construction, and the event stays the count's proof.
          const outcome = await handleRead(chatId, { kind: 'morning' })
          await logEvent(link.user_id, 'dispatch_outcome', { outcome })
          const { data: checkRows } = await supabaseAdmin
            .from('metrics_events')
            .select('id')
            .eq('user_id', link.user_id)
            .eq('type', 'passage_sent')
            .eq('payload->>kind', 'morning')
            .gte('created_at', dayStartUtc)
            .limit(1)
          if (checkRows && checkRows.length > 0) {
            sent++
            // Web Push mirror (2026-11-10): the same morning
            // passage also pings the learner's PWA subscriptions
            // through push-send, so the passage reaches the phone
            // even with Telegram muted or closed. Fire-and-forget
            // by design: a push failure never marks the morning
            // unsent (the Telegram send above is the delivery of
            // record) and never breaks the dispatch loop.
            try {
              const pushSecret = Deno.env.get('PUSH_ADMIN_SECRET') ?? ''
              if (pushSecret) {
                const lang = await langForLink(link)
                const copy = {
                  en: { title: 'Yonde Reader — your morning passage', body: 'Hori fitted a short passage to your level. It is waiting in Telegram and on your reading side in the app.' },
                  fr: { title: 'Yonde Reader — votre passage du matin', body: 'Hori a préparé un court passage à votre niveau. Il vous attend dans Telegram et sur votre page de lecture.' },
                  ja: { title: 'Yonde Reader — 朝の課題文', body: 'あなたのレベルに合わせた短い文章を用意しました。Telegramとアプリの読解ページで待っています。' },
                }[lang]
                await fetch(`${Deno.env.get('SUPABASE_URL') ?? ''}/functions/v1/push-send`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', 'X-Admin-Secret': pushSecret, apikey: Deno.env.get('SUPABASE_ANON_KEY') ?? '' },
                  body: JSON.stringify({ user_id: link.user_id, title: copy.title, body: copy.body, url: '/#reader', tag: 'morning-passage' }),
                })
              }
            } catch { /* mirror only — dispatch stands on the Telegram send */ }
          }
        } catch (err) {
          console.error('reader-bot: dispatch serve failed for one learner', err)
        }
      }
      // Kanji card echoes ride the same sweep (2026-11-15).
      await deliverDueCards()
      return json({ ok: true, due, sent })
    }

    // A web probe has no Telegram update either — log the
    // app's own report and answer (Doc 22 beacon).
    if (webProbe) {
      await logEvent(webProbe.userId, 'auto_listen_probe', webProbe.payload)
      return json({ ok: true, pong: true })
    }

    // A web automatic-listening chunk has no Telegram update —
    // transcribe, match, count, drop, and answer with counts.
    if (webChunk) {
      return await handleWebChunk(webChunk)
    }

    // A DM mirror call has no Telegram update — deliver the
    // cooked passage to the chat and answer with the outcome.
    if (webDm) {
      return await handleDmPassage(webDm)
    }

    // A dispatch call has no Telegram update — serve and return.
    if (dispatchMode) {
      return await handleDispatch()
    }

    // A voicejob call has no Telegram update either — deliver the
    // one worker-made voice and return.
    if (voiceJobId) {
      return await handleVoiceJob(voiceJobId)
    }

    // A cardjob call has no Telegram update either — the worker
    // finished rendering a kanji card; deliver its due echoes.
    if (cardJobId) {
      return await handleCardJob(cardJobId)
    }

    // ---------- update routing ----------
    // The bot joining a group posts its one briefing
    // (issue #53 follow-up, owner 2026-12-23).
    if (update.my_chat_member) {
      try { await handleMyChatMember(update.my_chat_member as Record<string, unknown>) }
      catch (err) { console.error('reader-bot: chat member handling failed', err) }
      return json({ ok: true })
    }
    // Reactions that teach (issue #53).
    if (update.message_reaction) {
      try { await handleReaction(update.message_reaction as Record<string, unknown>) }
      catch (err) { console.error('reader-bot: reaction handling failed', err) }
      return json({ ok: true })
    }
    if (update.callback_query) {
      const cb = update.callback_query as Record<string, unknown>
      if (String(cb.data ?? '').startsWith('mine:')) {
        try { await handleMine(cb) } catch (err) { console.error('reader-bot: mine failed', err) }
      } else if (String(cb.data ?? '').startsWith('again:')) {
        try { await handleAgain(cb) } catch (err) { console.error('reader-bot: again failed', err) }
      } else if (String(cb.data ?? '') === 'vnext') {
        try { await handleVoiceNext(cb) } catch (err) { console.error('reader-bot: voice next failed', err) }
      } else if (String(cb.data ?? '').startsWith('vpush:')) {
        try { await handleVoicePush(cb) } catch (err) { console.error('reader-bot: voice push failed', err) }
      } else if (String(cb.data ?? '') === 'door:read') {
        try { await handleDoorRead(cb) } catch (err) { console.error('reader-bot: door read failed', err) }
      } else if (String(cb.data ?? '').startsWith('level:')) {
        try { await handleLevel(cb) } catch (err) { console.error('reader-bot: level failed', err) }
      } else if (String(cb.data ?? '').startsWith('fit:')) {
        try { await handleFeedback(cb) } catch (err) { console.error('reader-bot: feedback failed', err) }
      } else if (String(cb.data ?? '').startsWith('gans:') || String(cb.data ?? '').startsWith('greveal:')) {
        try { await handleGroupCallback(cb) } catch (err) { console.error('reader-bot: group callback failed', err) }
      } else if (String(cb.data ?? '').startsWith('tutor:')) {
        try { await handleTutorCallback(cb) } catch (err) { console.error('reader-bot: tutor callback failed', err) }
      } else if (String(cb.data ?? '').startsWith('card')) {
        try { await handleCardCallback(cb) } catch (err) { console.error('reader-bot: card callback failed', err) }
      } else if (cb.id) {
        await tg(botToken, 'answerCallbackQuery', { callback_query_id: String(cb.id), text: '' })
      }
      return json({ ok: true })
    }

    const msg = update.message as Record<string, unknown> | undefined
    const chat = (msg?.chat ?? {}) as Record<string, unknown>
    const from = (msg?.from ?? {}) as Record<string, unknown>
    // Group mode (issue #47): /card starts a round everybody
    // answers, /score shows the scoreboard. Everything else
    // in a group is ignored politely.
    if (msg && (chat.type === 'group' || chat.type === 'supergroup')) {
      const gText = typeof msg.text === 'string' ? msg.text.trim() : ''
      const gCmd = gText.split(/\s+/)[0].split('@')[0].toLowerCase()
      try {
        if (gCmd === '/card' || gCmd === '/quiz') {
          await startGroupRound(Number(chat.id), from)
        } else if (gCmd === '/koe') {
          // Bare /koe reads the group's picture; /koe with a
          // question answers it straight (owner, 2027-01-02).
          const gRep = msg.reply_to_message as Record<string, unknown> | undefined
          const quoted = String(gRep?.text ?? gRep?.caption ?? '').trim()
          const args = gText.replace(/^\/koe(?:@\w+)?[\s,:]*/i, '').trim()
          if (args || quoted) {
            const question = `${quoted ? `[About: "${quoted.slice(0, 200)}"] ` : ''}${args || 'Can you explain this?'}`
            const asker = String(from.first_name ?? 'A member')
            await handleGroupKoeText(Number(chat.id), asker, question, Number(msg.message_id ?? 0))
          } else {
            await handleGroupKoeBrief(Number(chat.id))
          }
        } else if (/^koe\b/i.test(gText)) {
          const gRep = msg.reply_to_message as Record<string, unknown> | undefined
          const quoted = String(gRep?.text ?? gRep?.caption ?? '').trim()
          const bare = gText.replace(/^koe[\s,:]*/i, '')
          const question = `${quoted ? `[About: "${quoted.slice(0, 200)}"] ` : ''}${bare || 'How is our group doing?'}`
          const asker = String(from.first_name ?? 'A member')
          await handleGroupKoeText(Number(chat.id), asker, question, Number(msg.message_id ?? 0))
        } else if (gCmd === '/score') {
          await sendMessage(botToken, Number(chat.id), await groupScoreboard(Number(chat.id)))
        } else if (gCmd === '/jlpt') {
          await sendMessage(botToken, Number(chat.id), `${jlptLine()}\n\nMocks and full papers live in the app under Mock Exam. The coach here reads the same ledger and will say in this group when the work earns the next step.`)
        } else if (gCmd === '/start' || gCmd === '/yonde') {
          // The walk-in door (owner, 2026-12-23): the full
          // briefing, commands and reactions together, for
          // groups the bot joined before briefings existed
          // and for anyone who asks again.
          await sendGroupBriefing(Number(chat.id), true)
        } else if (gCmd === '/help') {
          await sendMessage(botToken, Number(chat.id),
            'Yonde group quiz. Send /card and everybody taps a reading. /score shows the scoreboard. Link your account in a private chat with me and group answers also move your personal deck.')
        }
      } catch (err) {
        console.error('reader-bot: group command failed', err)
      }
      return json({ ok: true })
    }
    // Reader is a private-chat surface; other chats are ignored politely.
    if (!msg || chat.type !== 'private') {
      return json({ ok: true })
    }
    // Voice notes route BEFORE the text gate: a voice message has
    // no .text at all, and it is the read-aloud proof (R2 v1).
    if (msg.voice) {
      // An open ambient session claims the voice note first
      // (Doc 22): inside a session, a voice note is a listening
      // stretch, never a read-aloud.
      try {
        if (!(await tryAmbientVoice(msg))) await handleVoiceNote(msg)
      } catch (err) { console.error('reader-bot: voice note handling failed', err) }
      return json({ ok: true })
    }
    // The icon receipt capture (owner walk-through,
    // 2026-12-23): when the owner sends the bot a message
    // carrying a custom emoji (the Yonde icon pack made
    // for this bot in @Stickers), save its id so the
    // reaction receipt can wear the icon instead of the
    // robot. Owner chat only; the id lands in his own
    // learner state where the parent can read it back.
    if (Number(chat.id) === 522466354 && Array.isArray(msg.entities)) {
      const ce = (msg.entities as Array<Record<string, unknown>>)
        .find((e) => e?.type === 'custom_emoji' && typeof e.custom_emoji_id === 'string')
      if (ce) {
        const link = await linkByChat(Number(chat.id))
        if (link) {
          const row = await loadState(link.user_id)
          const st = (row?.state ?? {}) as Record<string, unknown>
          st.receipt_emoji_id = String(ce.custom_emoji_id)
          await supabaseAdmin.from('learner_state')
            .upsert({ user_id: link.user_id, state: st, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
          await sendMessage(botToken, Number(chat.id), 'Icon saved. The receipt is yours now; Orion wires it in.')
        }
      }
    }
    if (typeof msg.text !== 'string') {
      return json({ ok: true })
    }
    const chatId = Number(chat.id)
    const text = (msg.text as string).trim()
    const [rawCmd, ...rest] = text.split(/\s+/)
    const cmd = rawCmd.split('@')[0].toLowerCase()

    // Heard Words session opening, shared by /listen and the
    // /start listen deep link (the app pitch's one-tap door —
    // Telegram delivers ?start=listen as "/start listen").
    const openListenSession = async (
      link: { user_id: string; declared_band?: string | null; declared_at?: string | null },
      via?: string,
    ) => {
      const lang = await langForLink(link)
      const existing = await ambientSessionByChat(chatId)
      const day = ambientDay()
      if (existing && existing.day === day && existing.card_message_id) {
        await sendMessage(botToken, chatId, bt(lang, 'ambient.alreadyOpen'))
        return
      }
      await supabaseAdmin
        .from('ambient_sessions')
        .upsert(
          { chat_id: chatId, user_id: link.user_id, card_message_id: null, day, opened_at: new Date().toISOString() },
          { onConflict: 'chat_id' },
        )
      const fresh = await ambientSessionByChat(chatId)
      if (fresh) await refreshAmbientCard(chatId, fresh, link, lang)
      await logEvent(link.user_id, 'ambient_session_opened', via ? { day, via } : { day })
    }

    try {
      if (cmd === '/reactions_on') {
        // Owner only (issue #53): extend the webhook's
        // allowed_updates so Telegram delivers reactions
        // and group join events at all. This is the one
        // place setWebhook is ever called from this
        // function, and only from the owner's own chat.
        if (chatId === 522466354) {
          const res = await tg(botToken, 'setWebhook', {
            url: 'https://rcckuxwvqgtyvovwpxaw.supabase.co/functions/v1/reader-bot',
            secret_token: webhookSecret,
            allowed_updates: ['message', 'callback_query', 'message_reaction', 'my_chat_member'],
          }) as { ok?: boolean } | null
          await sendMessage(botToken, chatId, res?.ok
            ? 'Reactions are on. The webhook now listens for reactions and group joins.'
            : 'The webhook update did not go through. Nothing changed.')
        }
      } else if (cmd === '/start') {
        const code = (rest[0] ?? '').trim()
        if (code === 'listen') {
          // The app's Heard Words door (Doc 22, 2026-11-09): the
          // pitch's button carries ?start=listen, so one tap in
          // the app opens the session here — no command to type,
          // which the first user rightly questioned. 'listen' can
          // never be a link code (codes are 10 characters), so
          // this check runs before the claim flow. An unlinked
          // chat gets the explainer, as any stranger does.
          const link = await linkByChat(chatId)
          if (!link) {
            await sendMessage(botToken, chatId, bt(telegramLang(), 'link.explainer'))
          } else {
            await openListenSession(link, 'deeplink')
          }
        } else if (!code) {
          // Amendment #7 (Bug 1): /start used to send the link
          // explainer to EVERY plain /start — including chats that
          // were already linked, which read as "you lost the
          // connection" when nothing was lost. The link is checked
          // FIRST now: a linked chat gets its true status (linked,
          // the basis in charge, and the doors); only a stranger
          // gets the explainer.
          const link = await linkByChat(chatId)
          if (!link) {
            await sendMessage(botToken, chatId, bt(telegramLang(), 'link.explainer'))
          } else {
            const row = await loadState(link.user_id)
            const state = (row?.state ?? {}) as Record<string, unknown>
            // The language rides the state row just loaded — no
            // second read for the status reply (amendment #11).
            const lang = languageFromState(state)
            const { band, bandSource, joke } = knownFor(state, declaredOf(link))
            const basisLine =
              bandSource === 'diagnosis'
                ? bt(lang, 'start.basisDiagnosis', { band })
                : bandSource === 'declared' && joke
                  ? bt(lang, 'start.basisDeclaredJoke')
                  : bandSource === 'declared'
                    ? bt(lang, 'start.basisDeclared', { band })
                    : bt(lang, 'start.basisNone')
            await sendMessage(
              botToken,
              chatId,
              bt(lang, 'start.status', { basis: basisLine }),
              {
                reply_markup: appKeyboard(lang, [
                  [{ text: bt(lang, 'start.sendPassage'), callback_data: 'door:read' }],
                ]),
              },
            )
          }
        } else {
          const { data: pending } = await supabaseAdmin
            .from('telegram_links')
            .select('user_id, link_expires_at')
            .eq('link_code', code)
            .is('chat_id', null)
            .maybeSingle()
          const unexpired = pending && (!pending.link_expires_at || new Date(pending.link_expires_at as string) > new Date())
          if (!unexpired) {
            await sendMessage(botToken, chatId, bt(telegramLang(), 'link.expired'))
          } else {
            const { error } = await supabaseAdmin
              .from('telegram_links')
              .update({
                chat_id: chatId,
                // Migration 00017: Telegram's signed Mini App
                // identity is the user, not the conversation.
                // Private chats make the two numbers equal today;
                // storing from.id explicitly keeps the identity
                // bridge correct if that ever stops being the
                // only shape this surface serves.
                telegram_user_id: typeof from.id === 'number' ? from.id : chatId,
                username: typeof from.username === 'string' ? from.username : null,
                linked_at: new Date().toISOString(),
                link_code: null,
                link_expires_at: null,
              })
              .eq('user_id', pending.user_id)
              .is('chat_id', null)
            if (error) {
              console.error('reader-bot: link claim failed')
              await sendMessage(botToken, chatId, bt(telegramLang(), 'link.failed'))
            } else {
              // Post-claim language (amendment #11): the claimed
              // user's state row may already carry a language
              // slice — resolve from it when it does; a user whose
              // app has not synced a choice yet hears English
              // until it does. No slice is ever written here.
              const claimLang = await langForUser(pending.user_id as string)
              // The welcome is the first guided step, not a dead
              // end: it carries the one continuation (a first
              // passage first, the app door last).
              await sendMessage(botToken, chatId, bt(claimLang, 'welcome'), { reply_markup: continuationKeyboard(claimLang) })
            }
          }
        }
      } else if (cmd === '/iconpack') {
        // Owner only: read the YondeIcon emoji pack through
        // the bot itself and save the icon's custom emoji
        // id. His own copy of the pack is Premium-locked in
        // his picker (Telegram gates SENDING custom emoji
        // behind Premium), but nothing stops the bot from
        // reading its own pack data (2026-12-23).
        if (chatId !== 522466354) return
        try {
          const res = await fetch(`https://api.telegram.org/bot${botToken}/getStickerSet`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'YondeIcon' }),
          })
          const data = await res.json() as { ok?: boolean; result?: { stickers?: Array<{ custom_emoji_id?: string }> } }
          const id = data?.result?.stickers?.[0]?.custom_emoji_id
          if (data?.ok && id) {
            const link = await linkByChat(chatId)
            if (link) {
              const row = await loadState(link.user_id)
              const st = (row?.state ?? {}) as Record<string, unknown>
              st.receipt_emoji_id = id
              await supabaseAdmin.from('learner_state')
                .upsert({ user_id: link.user_id, state: st, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
              await sendMessage(botToken, chatId, 'Icon pack read and saved. Orion wires the receipt now.')
            }
          } else {
            await sendMessage(botToken, chatId, 'The pack did not answer with an icon id. Tell Orion.')
          }
        } catch {
          await sendMessage(botToken, chatId, 'The pack read failed. Tell Orion.')
        }
      } else if (cmd === '/jlpt') {
        const jlptLink = await linkByChat(chatId)
        let jlptText = jlptLine()
        if (jlptLink) {
          const verdict = await judgeMember(jlptLink as Record<string, unknown>)
          if (verdict.stage === 'mock') jlptText += '\n\nYour next step: a first mock exam in the app. Your reading and card work says ready.'
          else if (verdict.stage === 'full') jlptText += '\n\nYour next step: the full paper in the app. You passed a mock; the full length is the real rehearsal.'
          else if (verdict.stage === 'proof') jlptText += '\n\nYou hold proof: a full sealed paper passed. The app profile carries it too.'
        }
        await sendMessage(botToken, chatId, jlptText)
      } else if (cmd === '/yonde') {
        // The briefing answers in private too (owner,
        // 2026-12-23: he asked for it here and a passage
        // came, because /yonde only existed in the group
        // router and the text fell through). The album is
        // the commands and reactions chart: since solo
        // and group work the same, it is his briefing
        // as much as any group's.
        await sendGroupBriefing(chatId, true)
      } else if (cmd === '/quiz') {
        // A round in private too (owner, 2026-12-23: he
        // asked what /quiz does here and it sent him a
        // passage, because the private router never had
        // the command and it fell through to free text).
        // Solo is the group game with an audience of one:
        // same rounds, same board, per his ruling.
        await startGroupRound(chatId, from)
      } else if (cmd === '/score') {
        // The same board as groups (owner, 2026-12-23:
        // solo and group work the same). Here it holds
        // one row, yours: quiz points and reaction points
        // together, exactly as a group would show them.
        await sendMessage(botToken, chatId, await groupScoreboard(chatId))
      } else if (cmd === '/card') {
        // A card on demand in private chat (owner found it
        // missing, 2026-12-23: /card existed only as a
        // group command). The next due card goes out, or
        // the soonest upcoming one when nothing is due;
        // an empty deck gets one honest line.
        const cardLink = await linkByChat(chatId)
        if (cardLink) {
          const { data: rows } = await supabaseAdmin.from('kanji_cards')
            .select('user_id, kanji, sends, first_seen_at, reading, meaning')
            .eq('user_id', cardLink.user_id)
            .lt('sends', CARD_ECHO_HOURS.length)
            .order('next_due_at', { ascending: true }).limit(1)
          const row = (rows?.[0] ?? null) as CardRow | null
          if (row) {
            const status = await startCardQuiz(chatId, [row], '', true)
            if (status === 'queued') {
              // The card's faces are not rendered yet
              // (owner, 2026-12-23: "/card not reacting" —
              // the first ask met total silence while the
              // render ran). Say so, and the finished render
              // delivers itself through handleCardJob
              // because the job carries this chat.
              await sendMessage(botToken, chatId, 'Drawing your next card now. It arrives here in a few seconds.')
            }
          }
          else await sendMessage(botToken, chatId, 'No cards are waiting right now. New ones join your deck as passages introduce new kanji.')
        }
      } else if (cmd === '/read') {
        await handleRead(chatId, { interactive: true })
      } else if (cmd === '/app') {
        // The typed door (amendment #7): the whole app, one tap —
        // the chat stays the reading shelf; sessions, the checkup
        // and Koe's calls live in Yonde itself.
        const appLink = await linkByChat(chatId)
        const appLang = await langForLink(appLink)
        await sendMessage(
          botToken,
          chatId,
          bt(appLang, 'app.reply'),
          { reply_markup: appKeyboard(appLang) },
        )
      } else if (cmd === '/level') {
        // Re-opens the one-tap question at any time (Doc 16 §5
        // amendment #3), with the intro line naming the basis
        // currently in charge. Unlinked chats get the explainer —
        // there is no row to declare onto.
        const link = await linkByChat(chatId)
        if (!link) {
          await sendMessage(botToken, chatId, bt(telegramLang(), 'link.explainer'))
        } else {
          const row = await loadState(link.user_id)
          const state = (row?.state ?? {}) as Record<string, unknown>
          const lang = languageFromState(state)
          const { band, bandSource, joke } = knownFor(state, declaredOf(link))
          await sendMessage(botToken, chatId, botLevelIntro(lang, bandSource, bandSource === 'none' ? null : band, joke), {
            reply_markup: levelKeyboard(bt(lang, 'level.notSure')),
          })
        }
      } else if (cmd === '/unlink') {
        const { data: cleared } = await supabaseAdmin
          .from('telegram_links')
          .update({ chat_id: null, telegram_user_id: null, username: null, linked_at: null })
          .eq('chat_id', chatId)
          .select('user_id')
        // The confirmation speaks the language the account had
        // chosen — resolved from the just-unlinked user's state
        // row (the slice survives unlinking; only the chat link
        // was cleared). A chat that was never linked hears
        // English.
        const unlinkLang = cleared && cleared.length > 0
          ? await langForUser(String(cleared[0].user_id))
          : 'en'
        await sendMessage(
          botToken,
          chatId,
          cleared && cleared.length > 0
            ? bt(unlinkLang, 'unlink.done')
            : bt('en', 'unlink.notLinked'),
        )
      } else if (cmd === '/koe') {
        // Koe's own door (issue #86): the tutor, greeted by
        // name when she has one, asking when she does not.
        // Asked something outright — '/koe what is 額?' — or
        // called on a reply — '/koe' under a quoted card or
        // passage — she answers straight away (owner,
        // 2027-01-02: ask anything, together or in reply).
        const koeLink = await linkByChat(chatId)
        if (!koeLink) {
          await sendMessage(botToken, chatId, bt(telegramLang(), 'link.explainer'))
        } else {
          const koeArgs = rest.join(' ').trim()
          const replyCtx = await replyContextFor(chatId, msg)
          if (koeArgs || replyCtx) {
            const asked = await handleTutorText(
              chatId, koeLink,
              koeArgs || 'Can you explain this?',
              replyCtx ?? '',
            )
            if (asked) return json({ ok: true })
          }
          const row = await loadState(koeLink.user_id)
          const state = (row?.state ?? {}) as Record<string, unknown>
          const callName = state.callName as { name?: string } | undefined
          if (callName?.name) {
            await sendMessage(botToken, chatId, esc(`Hi, ${callName.name}. Koe here. Ask me anything about your Japanese, and I will pitch it to what your fleet knows about you.`), { reply_markup: tutorKeyboard() })
          } else if (state.tutorNameAsked === true) {
            await sendMessage(botToken, chatId, 'Koe here. Ask me anything about your Japanese. And my question still stands, whenever you like: how should I call you?', { reply_markup: tutorKeyboard() })
          } else {
            state.tutorAwaitingName = true
            state.tutorNameAsked = true
            await saveStateDoc(koeLink.user_id, state)
            await sendMessage(botToken, chatId, 'Koe here, your Sensei. Before anything else: how should I call you?', { reply_markup: tutorKeyboard() })
          }
        }
      } else if (cmd === '/help') {
        const helpLink = await linkByChat(chatId)
        const helpLang = await langForLink(helpLink)
        await sendMessage(botToken, chatId, bt(helpLang, 'help'), { reply_markup: appKeyboard(helpLang) })
      } else if (cmd === '/listen') {
        // Heard Words (Doc 22): open a listening session. Linked
        // chats only — heard words need an account to land in.
        const link = await linkByChat(chatId)
        if (!link) {
          await sendMessage(botToken, chatId, bt(telegramLang(), 'ambient.needLink'))
        } else {
          await openListenSession(link)
        }
      } else if (cmd === '/stop') {
        const session = await ambientSessionByChat(chatId)
        if (session) {
          const link = await linkByChat(chatId)
          const lang = await langForLink(link)
          const rows = await heardRowsFor(session.user_id, ambientDay())
          const s = summariseHeard(rows)
          if (session.card_message_id) {
            await tg(botToken, 'unpinChatMessage', { chat_id: chatId, message_id: session.card_message_id })
          }
          await supabaseAdmin.from('ambient_sessions').delete().eq('chat_id', chatId)
          await logEvent(session.user_id, 'ambient_session_closed', { sticking: s.sticking.length, total: s.totalHearings })
          await sendMessage(botToken, chatId, bt(lang, 'ambient.closed', { sticking: s.sticking.length, total: s.totalHearings }))
        }
      } else {
        // Free text (integration audit): any other words from a
        // linked chat are not a command, and dumping the command
        // catalogue on them was a dead end dressed as help. The
        // reply stays in context — Hori's one job, the next
        // passage one tap away — and the catalogue lives behind
        // /help, where it was asked for. An unlinked chat gets
        // the explainer, in Telegram's own reported language.
        const freeLink = await linkByChat(chatId)
        if (!freeLink) {
          await sendMessage(botToken, chatId, bt(telegramLang(), 'link.explainer'))
        } else if (text.length <= 16 && !text.includes('\n')
          && await (async () => {
            // A short reply while a card question is open
            // is the reading answer (issue #43).
            const quiz = await loadCardQuiz(freeLink.user_id)
            if (!quiz) return false
            return resolveCardQuestion(chatId, freeLink.user_id, quiz, text)
          })()) {
          // graded; the verdict and next question are sent
        } else if (await handleTutorText(chatId, freeLink, text, (await replyContextFor(chatId, msg)) ?? '')) {
          // Koe answered; her message carries the doors.
        } else {
          const freeLang = await langForUser(freeLink.user_id)
          await sendMessage(botToken, chatId, bt(freeLang, 'chat.contextReply'), { reply_markup: continuationKeyboard(freeLang) })
        }
      }
    } catch (err) {
      console.error('reader-bot: message handling failed', err)
    }
    // Always 200 after the secret check: a non-200 makes Telegram
    // retry the same update, which helps nobody.
    return json({ ok: true })
  } catch (err) {
    console.error('reader-bot error:', err)
    return json({ error: 'Internal server error' }, 500)
  }
})
