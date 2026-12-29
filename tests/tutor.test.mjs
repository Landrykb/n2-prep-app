// Tutor actions (issue #83): the protocol that lets the AI
// Tutor act in the app. Pins the validation rules (nothing
// malformed ever becomes a button), the reply splitter (a
// learner never sees raw action JSON), and the one real
// write the layer performs: a queue add through queue.js,
// deduped like every other door into the one queue.
import assert from 'node:assert'

let passed = 0
function check(name, fn) {
  try {
    fn()
    passed++
    console.log('  ok', name)
  } catch (err) {
    console.error('FAIL', name)
    throw err
  }
}

// queue.js persists to localStorage; give it an in-memory one.
const store = new Map()
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
}

const lib = await import('../src/lib/tutorActions.js')
const { loadQueue } = await import('../src/lib/queue.js')

check('validation keeps a well-formed queue action', () => {
  const out = lib.validateTutorActions([{ type: 'add_to_queue', front: '証明', back: 'proof', reading: 'しょうめい', note: 'n.' }])
  assert.equal(out.length, 1)
  assert.equal(out[0].front, '証明')
})

check('validation drops a queue action missing its back', () => {
  assert.deepEqual(lib.validateTutorActions([{ type: 'add_to_queue', front: 'x' }]), [])
})

check('validation drops an open action to an invented view', () => {
  assert.deepEqual(lib.validateTutorActions([{ type: 'open', view: 'admin-panel' }]), [])
  assert.equal(lib.validateTutorActions([{ type: 'open', view: 'reader' }]).length, 1)
})

check('validation caps at two actions and drops unknown types', () => {
  const out = lib.validateTutorActions([
    { type: 'make_passage' },
    { type: 'delete_account' },
    { type: 'open', view: 'mock' },
    { type: 'open', view: 'twin' },
  ])
  assert.deepEqual(out.map((a) => a.type), ['make_passage', 'open'])
})

check('validation truncates oversized fields', () => {
  const out = lib.validateTutorActions([{ type: 'add_to_queue', front: 'あ'.repeat(80), back: 'b'.repeat(400) }])
  assert.equal([...out[0].front].length <= 60, true)
  assert.equal(out[0].back.length, 300)
})

check('parse strips a trailing actions block and validates it', () => {
  const reply = 'Here is the word.\n\n```actions\n[{"type":"add_to_queue","front":"証明","back":"proof"}]\n```'
  const { text, actions } = lib.parseTutorActions(reply)
  assert.equal(text, 'Here is the word.')
  assert.equal(actions.length, 1)
})

check('parse leaves a plain reply untouched', () => {
  const { text, actions } = lib.parseTutorActions('Just an answer.')
  assert.equal(text, 'Just an answer.')
  assert.deepEqual(actions, [])
})

check('parse survives a broken actions block without showing it', () => {
  const { text, actions } = lib.parseTutorActions('Answer.\n\n```actions\n[not json\n```')
  assert.equal(text, 'Answer.')
  assert.deepEqual(actions, [])
})

check('executing a queue action adds one card, deduped on repeat', () => {
  const action = { type: 'add_to_queue', front: '証拠', back: 'evidence', reading: 'しょうこ', note: '' }
  const first = lib.executeTutorAction(action)
  assert.equal(first.ok, true)
  assert.equal(first.added, 1)
  const second = lib.executeTutorAction(action)
  assert.equal(second.added, 0)
  const queue = loadQueue().filter((i) => i.front === '証拠')
  assert.equal(queue.length, 1)
  assert.equal(queue[0].source, 'ai-tutor')
})

check('labels name the thing the tap will do', () => {
  assert.match(lib.tutorActionLabel({ type: 'add_to_queue', front: '証明' }), /証明/)
  assert.match(lib.tutorActionLabel({ type: 'open', view: 'reader' }), /Reader/)
  assert.match(lib.tutorActionLabel({ type: 'make_passage' }), /Tsuku/)
})


// The name conversation (issue #85): capture rules and the
// shared slice the name rides on.
const ls = await import('../src/lib/learnerState.js')
const sm = await import('../src/lib/stateMerge.js')

check('name capture: explicit forms work any time', () => {
  assert.equal(lib.nameFromMessage('call me Landry', false), 'Landry')
  assert.equal(lib.nameFromMessage('My name is Aya', false), 'Aya')
  assert.equal(lib.nameFromMessage('change my name to Ken', false), 'Ken')
})

check('name capture: an awaited short reply is the name', () => {
  assert.equal(lib.nameFromMessage('Landry', true), 'Landry')
  assert.equal(lib.nameFromMessage('Landry Kassa', true), 'Landry Kassa')
})

check('name capture: real messages are not names', () => {
  assert.equal(lib.nameFromMessage('What does 証明 mean?', true), null)
  assert.equal(lib.nameFromMessage('Please explain the difference between は and が in detail', true), null)
  assert.equal(lib.nameFromMessage('Quiz me on N2 grammar please', false), null)
  assert.equal(lib.nameFromMessage('', true), null)
})

check('call name slice: save, load, collect', () => {
  ls.saveCallName('  Landry  ')
  assert.equal(ls.loadCallName().name, 'Landry')
  assert.equal(ls.collectLearnerState().callName.name, 'Landry')
  assert.equal(ls.saveCallName('   ').name, 'Landry') // empty never erases
})

check('call name merge: the newer name wins', () => {
  const older = { callName: { name: 'Old', at: '2026-12-01T00:00:00.000Z' } }
  const newer = { callName: { name: 'New', at: '2026-12-30T00:00:00.000Z' } }
  assert.equal(sm.mergeLearnerState(older, newer).callName.name, 'New')
  assert.equal(sm.mergeLearnerState(newer, older).callName.name, 'New')
})

console.log(`tutor.test: ${passed} checks passed`)
