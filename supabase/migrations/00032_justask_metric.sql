-- Elevation 2 (issue #28): the Just ask drill records its
-- outcome as a metrics event; the whitelist learns it in the
-- same migration (the standing lesson: an unlisted type
-- fails silently forever).
alter table public.metrics_events drop constraint if exists metrics_events_type_check;
alter table public.metrics_events add constraint metrics_events_type_check
  check (type = any (array[
    'session_completed','diagnosis_completed','call_outcome','effort_check',
    'passage_sent','reading_opened','passage_completed','word_tapped','word_mined',
    'shadow_attempted','shadow_scored','passage_generated','generation_failed',
    'reading_feedback','level_declared','ambient_chunk','auto_listen_probe',
    'passage_dm','dispatch_outcome','passage_heldback','kanji_card_sent',
    'justask_answered'
  ]));
