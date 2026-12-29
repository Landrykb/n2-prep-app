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

console.log(`tutor.test: ${passed} checks passed`)
