-- Grammar highlight (issue #48, owner 2026-12-15): the
-- reading teaches new grammar like new kanji, highlighted
-- with its level. One tagged pattern per passage:
-- { pattern, level, meaning, example }.
alter table public.reading_passages
  add column if not exists grammar jsonb;
