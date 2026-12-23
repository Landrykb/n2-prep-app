-- 00036: the N7 declaration must be storable (issue #73).
--
-- Amendment #7 made 'N7' a real level answer: the bot
-- stores the declaration RAW in telegram_links and
-- resolveBand normalizes it to N5 with the joke
-- remembered. But the table's original CHECK only
-- allows N5..N1, so every N7 tap failed its write and
-- the learner was told the save failed (owner,
-- 2026-12-23: choosing N7+ "does not save, it says did
-- not save try again"). Widen the CHECK to the full
-- set the code can write. Nothing else changes.
alter table public.telegram_links
  drop constraint telegram_links_declared_band_check;
alter table public.telegram_links
  add constraint telegram_links_declared_band_check
  check (declared_band = any (array['N5', 'N4', 'N3', 'N2', 'N1', 'N7']));
