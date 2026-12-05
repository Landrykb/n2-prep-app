// Trap anatomy (Elevation 3): the counts must be real — every
// type in a built paper gets an anatomy entry whose total
// matches the scored paper exactly.
import assert from 'node:assert/strict'
import { buildMockExam, scoreExam, typeAnatomy, TYPE_LABEL } from '../src/lib/mockExam.js'

for (const seed of [7, 42, 2026]) {
  const exam = buildMockExam('quick', seed, { level: 'N2' })
  const scored = scoreExam(exam, {})
  const anatomy = typeAnatomy(exam)
  for (const [label, t] of Object.entries(scored.byType)) {
    assert.ok(anatomy[label], `seed ${seed}: anatomy exists for ${label}`)
    assert.equal(anatomy[label].total, t.total, `seed ${seed}: ${label} total matches the scored paper`)
    assert.ok(anatomy[label].sameShape <= anatomy[label].total, `${label}: sameShape bounded`)
    assert.ok(anatomy[label].withContext <= anatomy[label].total, `${label}: withContext bounded`)
  }
  assert.ok(anatomy[TYPE_LABEL['reading']].passages >= 1, 'reading questions hang on at least one passage')
}

console.log('anatomy: counts match scored papers across 3 seeds')
