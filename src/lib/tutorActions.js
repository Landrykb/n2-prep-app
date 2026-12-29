// TUTOR ACTIONS — the AI Tutor's hands in the app (issue #83).
//
// Until now the tutor could only talk: it read the Twin and
// answered, but nothing it taught could be kept, and no next
// step it recommended could be started from the chat. This
// module is the action layer. The chat function may propose
// up to two actions per reply (validated there, and again
// here — the client never trusts the wire); each renders as
// its own button under the reply and executes ONLY on the
// learner's tap, through the app's existing functions:
//
//   add_to_queue  -> queue.js addToQueue, the one review queue
//   open          -> the hash router, a named surface
//   make_passage  -> the Reader's existing cook door (the
//                    'jpn:reader-cook' flag Heard Words uses,
//                    plus the 'yonde:cook' event for a Reader
//                    that is already mounted)
//
// Free chat still writes no measurements to the Twin; an
// action is a door or a queue card the learner chose, which
// is a different thing from the tutor grading the learner.

import { addToQueue } from './queue.js'

// The surfaces an action may open: real route ids from
// App.jsx's nav table, nothing invented.
export const TUTOR_VIEWS = {
  session: "Today's session",
  reader: 'Reader',
  sensei: 'Yobidashi call with Koe',
  diagnosis: 'Diagnosis',
  twin: 'My Twin',
  loop: 'Fleet Loop',
  coach: 'Weekly letter',
  voice: 'Voice Loop',
  mine: 'Mining',
  drills: 'Drills',
  speed: 'Speed Cards',
  mock: 'Mock Exam',
  bjt: 'BJT Trainer',
  dictionary: 'Dictionary',
  lessons: 'Lessons',
  reading: 'Reading',
  errors: 'Error Log',
  plan: 'Study Plan',
}

const str = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : '')

/** Sanitize a raw actions array from anywhere (the wire, a
 *  stored chat log) into at most two executable actions.
 *  Anything malformed is dropped, never repaired. */
export function validateTutorActions(raw) {
  if (!Array.isArray(raw)) return []
  const out = []
  for (const a of raw) {
    if (!a || typeof a !== 'object') continue
    if (a.type === 'add_to_queue') {
      const front = str(a.front, 60)
      const back = str(a.back, 300)
      if (!front || !back) continue
      out.push({ type: 'add_to_queue', front, back, reading: str(a.reading, 60), note: str(a.note, 200) })
    } else if (a.type === 'open') {
      if (typeof a.view === 'string' && Object.prototype.hasOwnProperty.call(TUTOR_VIEWS, a.view)) {
        out.push({ type: 'open', view: a.view })
      }
    } else if (a.type === 'make_passage') {
      out.push({ type: 'make_passage' })
    }
    if (out.length >= 2) break
  }
  return out
}

/** Split a model reply into its visible text and its action
 *  proposals. The protocol is one fenced block at the very
 *  end: ```actions [ ...json... ] ```. The chat function
 *  strips it server-side; this client copy exists so the
 *  rule is testable and a stored or unstripped reply can
 *  never show the learner raw JSON. */
export function parseTutorActions(text) {
  const src = String(text || '')
  const m = src.match(/```actions\s*([\s\S]*?)```\s*$/)
  if (!m) return { text: src, actions: [] }
  let parsed = null
  try { parsed = JSON.parse(m[1]) } catch { parsed = null }
  return { text: src.slice(0, m.index).trimEnd(), actions: validateTutorActions(parsed) }
}

/** The button label for a proposed action. */
export function tutorActionLabel(action) {
  if (!action) return ''
  if (action.type === 'add_to_queue') return `Add ${action.front} to my queue`
  if (action.type === 'open') return `Open ${TUTOR_VIEWS[action.view] || action.view}`
  if (action.type === 'make_passage') return 'Tsuku, make me a passage'
  return ''
}

/** The confirmation shown once an action has run. */
export function tutorActionDoneLabel(action, result) {
  if (!action) return ''
  if (action.type === 'add_to_queue') return result?.added ? 'In your queue' : 'Already in your queue'
  if (action.type === 'open') return 'Opened'
  if (action.type === 'make_passage') return 'Tsuku is on it'
  return 'Done'
}

export function navigateToView(view) {
  if (typeof window === 'undefined') return false
  window.location.hash = `#/${view}`
  return true
}

/** Execute one validated action through the app's own
 *  functions. Returns a small result object for the
 *  confirmation label; never throws. */
export function executeTutorAction(action) {
  try {
    if (action.type === 'add_to_queue') {
      const { added } = addToQueue([{
        front: action.front,
        back: action.back,
        reading: action.reading || '',
        note: action.note || '',
        source: 'ai-tutor',
      }])
      return { ok: true, added }
    }
    if (action.type === 'open') {
      return { ok: navigateToView(action.view) }
    }
    if (action.type === 'make_passage') {
      // The Reader's cook door, exactly as Heard Words uses
      // it: the flag is consumed when the Reader next loads
      // its context; the event covers a Reader that is
      // already mounted behind the chat.
      try { sessionStorage.setItem('jpn:reader-cook', '1') } catch { /* the event still fires */ }
      navigateToView('reader')
      if (typeof window !== 'undefined') {
        setTimeout(() => { try { window.dispatchEvent(new Event('yonde:cook')) } catch { /* nothing to notify */ } }, 900)
      }
      return { ok: true }
    }
  } catch { /* an action that fails leaves the chat untouched */ }
  return { ok: false }
}

/** The name conversation (issue #85): pull a call name out
 *  of a chat message, deterministically. Explicit forms
 *  work any time ('call me X', 'my name is X', 'change my
 *  name to X'); while Koe is awaiting the answer to her
 *  name question, a short plain reply IS the answer.
 *  Anything longer, questioning or sentence-like is a
 *  message, not a name, and returns null. */
export function nameFromMessage(text, awaiting = false) {
  const src = String(text || '').trim()
  if (!src || src.includes('\n')) return null
  const clean = (raw) => {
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
