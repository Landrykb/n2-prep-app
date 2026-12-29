// The learner state document (P0-1): the slices of a learner's data that
// are ASSETS — the ONE queue above all — gathered into one document for
// cloud sync (stateSync.js) in the same shape the merge logic
// (stateMerge.js) consumes:
//
//   { queue, profile, diagnosis, diagnosisHistory, promise, declaredLevel, callName, encounters, language, modeSpells, plan, session, callHistory }
//
// Local storage stays the offline source of truth; this module only
// reads/writes the existing keys. Diagnosis history writes go through
// twin.js's pushDiagnosisHistory, which emits on the save-event bus
// itself so the history slice stays honest. callHistory is the one
// slice that lives inside another module's compound document (the
// call state): collect reads its history out, apply unions a merged
// history back in — settings and day slots never ride the document.

import { QUEUE_KEY, loadQueue } from './queue.js'
import { PROFILE_KEY, DIAGNOSIS_KEY, loadProfile, loadDiagnosis } from './profile.js'
import { PROMISE_KEY, loadPromise } from './promise.js'
import { emitLearnerStateSaved } from './stateEvents.js'
import { ENCOUNTERS_KEY, collectEncounterWords } from './encounters.js'
import { MODE_SPELLS_KEY, loadModeSpells } from './day30.js'
import { VOICE_CAST_KEY, loadVoiceCast } from './voicePreference.js'
import { PLAN_KEY, loadPlanState } from './planner.js'
import { SESSION_KEY, loadSessionState } from './session.js'
import { loadCallHistory, applyCallHistory } from './calls.js'

export const DIAGNOSIS_HISTORY_KEY = 'jpn:diagnosisHistory:v1'
export const DECLARED_LEVEL_KEY = 'jpn:declaredLevel:v1'
export const LANGUAGE_KEY = 'jpn:language:v1'
export const STATE_SYNCED_EVENT = 'jpn:state-synced'

export function loadDiagnosisHistory() {
  try {
    const raw = localStorage.getItem(DIAGNOSIS_HISTORY_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed : []
  } catch { return [] }
}

// The declared level — the shared contract with the Telegram Reader
// (levelBasis.js): { band: <raw value, 'N7' included>, at: <ISO> }.
// One declaration, stored once, read by the app and the bot alike;
// precedence (diagnosis > declaration > none) lives in levelBasis.js.
export function loadDeclaredLevel() {
  try {
    const parsed = JSON.parse(localStorage.getItem(DECLARED_LEVEL_KEY) || 'null')
    return parsed && typeof parsed.band === 'string' ? parsed : null
  } catch { return null }
}

// The one-shot serve tap (owner, 2026-12-24): changing the
// level is "to get something of higher or lower level once;
// immediately after, the tested materials." A pick over a
// checkup is stored HERE, device-local and never synced:
// the Reader on this device peeks it on its next load,
// sends it with that one serve request, and clears it the
// moment the serve lands. It is never a standing level.
export const SERVE_TAP_KEY = 'jpn:serveTap:v1'
const SERVE_TAP_BANDS = ['N5', 'N4', 'N3', 'N2', 'N1', 'N7']
const SERVE_TAP_MAX_AGE_MS = 30 * 60 * 1000

export function saveServeTap(band) {
  const record = { band, at: new Date().toISOString() }
  try { localStorage.setItem(SERVE_TAP_KEY, JSON.stringify(record)) } catch { /* storage unavailable: the tap simply does not survive */ }
  return record
}

export function peekServeTap() {
  try {
    const parsed = JSON.parse(localStorage.getItem(SERVE_TAP_KEY) || 'null')
    if (!parsed || !SERVE_TAP_BANDS.includes(parsed.band)) return null
    const age = Date.now() - Date.parse(parsed.at ?? '')
    if (!Number.isFinite(age) || age < 0 || age > SERVE_TAP_MAX_AGE_MS) return null
    return parsed.band
  } catch { return null }
}

export function clearServeTap() {
  try { localStorage.removeItem(SERVE_TAP_KEY) } catch { /* nothing to clear */ }
}

/** Record a declaration (raw band, 'N7' included) and notify the
 *  save-event bus so stateSync pushes the new state document. */
export function saveDeclaredLevel(band) {
  const record = { band, at: new Date().toISOString() }
  try {
    localStorage.setItem(DECLARED_LEVEL_KEY, JSON.stringify(record))
    emitLearnerStateSaved()
  } catch { /* storage unavailable — the declaration simply stays unset */ }
  return record
}

// The UI language (Doc 20): { lang: 'en'|'fr'|'ja', at: <ISO> } — the
// same single-document contract as declaredLevel. Per-user and
// account-bound: the choice rides the synced state document, so it
// follows the account to every device; the localStorage key doubles
// as the instant-boot mirror the LanguageProvider reads first.
// No stored choice → null → the UI is English, exactly as before.
// The call name (owner, 2026-12-30, issue #85): what Koe
// calls the learner. { name, at } on the same single-
// document contract as declaredLevel and language: asked
// once by the tutor (in the app or on Telegram), synced
// with the account, changeable any time, and read by every
// surface that speaks to the learner. It is a form of
// address, never a measurement: the Twin does not learn
// from it.
export const CALL_NAME_KEY = 'jpn:callname:v1'

export function loadCallName() {
  try {
    const parsed = JSON.parse(localStorage.getItem(CALL_NAME_KEY) || 'null')
    return parsed && typeof parsed.name === 'string' && parsed.name.trim() ? parsed : null
  } catch { return null }
}

/** Record the call name (trimmed, capped) and notify the
 *  save-event bus so the name follows the account. An empty
 *  name records nothing. */
export function saveCallName(name) {
  const clean = typeof name === 'string' ? name.trim().slice(0, 40) : ''
  if (!clean) return loadCallName()
  const record = { name: clean, at: new Date().toISOString() }
  try {
    localStorage.setItem(CALL_NAME_KEY, JSON.stringify(record))
    emitLearnerStateSaved()
  } catch { /* storage unavailable: the name simply stays unset */ }
  return record
}

export const LANGUAGE_IDS = ['en', 'fr', 'ja']

export function loadLanguage() {
  try {
    const parsed = JSON.parse(localStorage.getItem(LANGUAGE_KEY) || 'null')
    return parsed && LANGUAGE_IDS.includes(parsed.lang) ? parsed : null
  } catch { return null }
}

/** Record a language choice (validated) and notify the save-event
 *  bus so stateSync pushes the new state document. */
export function saveLanguage(lang) {
  if (!LANGUAGE_IDS.includes(lang)) return loadLanguage()
  const record = { lang, at: new Date().toISOString() }
  try {
    localStorage.setItem(LANGUAGE_KEY, JSON.stringify(record))
    emitLearnerStateSaved()
  } catch { /* storage unavailable — the choice simply stays unset */ }
  return record
}

export function collectLearnerState() {
  return {
    queue: loadQueue(),
    profile: loadProfile(),
    diagnosis: loadDiagnosis(),
    diagnosisHistory: loadDiagnosisHistory(),
    promise: loadPromise(),
    declaredLevel: loadDeclaredLevel(),
    callName: loadCallName(),
    // Fit v2 (amendment #10): words genuinely met outside the queue
    // (encounters.js) — the server-side fit reads them from this
    // same document and grants them full proven credit.
    encounters: collectEncounterWords(),
    language: loadLanguage(),
    voiceCast: loadVoiceCast(),
    // Cohort readiness (day30.js, Doc 11 §7): Twin mode spells —
    // union-merged by startedAt so the mode history (and the
    // bad-week gate measurement) survives across devices.
    modeSpells: loadModeSpells(),
    // Integration audit #7/#9: Saki's plan state and the in-progress
    // session ride the document too — one guided day, one session,
    // the same on every device (merge rules in stateMerge.js).
    plan: loadPlanState(),
    session: loadSessionState(),
    // Calls kept (calls.js): the history follows the account, so
    // the list is the same in the PWA, the browser and the
    // Telegram Mini App — it was device-local and read empty
    // everywhere except the surface that recorded it.
    callHistory: loadCallHistory(),
  }
}

const SLICE_KEYS = [
  ['queue', QUEUE_KEY],
  ['profile', PROFILE_KEY],
  ['diagnosis', DIAGNOSIS_KEY],
  ['diagnosisHistory', DIAGNOSIS_HISTORY_KEY],
  ['promise', PROMISE_KEY],
  ['declaredLevel', DECLARED_LEVEL_KEY],
  ['callName', CALL_NAME_KEY],
  ['encounters', ENCOUNTERS_KEY],
  ['language', LANGUAGE_KEY],
  ['voiceCast', VOICE_CAST_KEY],
  ['modeSpells', MODE_SPELLS_KEY],
  ['plan', PLAN_KEY],
  ['session', SESSION_KEY],
]

/** Write a (merged) state document back to the local keys, verbatim —
 *  slices are stored exactly as collected so timestamps survive the
 *  round trip and the merge guards keep meaning what they mean. */
export function applyLearnerState(state) {
  if (!state) return
  try {
    for (const [slice, key] of SLICE_KEYS) {
      if (state[slice] !== undefined && state[slice] !== null) {
        localStorage.setItem(key, JSON.stringify(state[slice]))
      }
    }
    // The call history lives inside the call state's own document;
    // union the merged history back into it (never a blind write).
    if (Array.isArray(state.callHistory)) applyCallHistory(state.callHistory)
    window.dispatchEvent(new CustomEvent(STATE_SYNCED_EVENT))
  } catch { /* storage unavailable — local state simply stays as it was */ }
}
