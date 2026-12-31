-- 00039: the street lane joins the passage bank (issue #93,
-- 2026-12-30). reading_passages.source learns 'street':
-- real sign texts with authored companion lines, seeded by
-- scripts/build-reader-bank.mjs from src/data/streetSigns.js.
-- Same widening pattern as 00010 (foundry) and 00028
-- (graded); RLS and every other policy are untouched.
alter table public.reading_passages drop constraint if exists reading_passages_source_check;
alter table public.reading_passages
  add constraint reading_passages_source_check
  check (source in ('bank', 'scene', 'foundry', 'graded', 'street'));
