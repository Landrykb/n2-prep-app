-- Word cards (owner, 2027-01-02: the deck kept sending the
-- same three single kanji — "not even combinations like full
-- words like I imagined"). The dose a serve carries is WORDS;
-- until now only their bare glyphs were carded, so a small
-- deck recycled the same few kanji forever. The word itself
-- now joins the same echo schedule (row.kanji holds the
-- word's surface), and its reading + first gloss ride the row
-- so the quiz can grade "how do you read this" and the answer
-- can teach — a word's reading is looked up, never invented.
-- Single-kanji rows are untouched: their readings still come
-- from card-readings.json, so both columns stay null there.
alter table public.kanji_cards add column if not exists reading text;
alter table public.kanji_cards add column if not exists meaning text;
