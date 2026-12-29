-- Tutor reaction targets (issue #86): Koe's tutor replies
-- on Telegram become reaction targets like cards and
-- passages, so a learner can react to an answer itself
-- (explain it simpler, more like this, that missed).
-- Widens the kind check on reaction_targets with 'tutor';
-- every existing row and policy is untouched.
alter table public.reaction_targets
  drop constraint if exists reaction_targets_kind_check;
alter table public.reaction_targets
  add constraint reaction_targets_kind_check
  check (kind in ('card', 'passage', 'round', 'tutor'));
