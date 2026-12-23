-- 00037: the group exam coach (issue #75).
--
-- group_updates claims the one daily update per group:
-- the (chat_id, update_on) pair is the once-a-day
-- guarantee for the random-time post.
-- group_stage_claims claims each exam suggestion once
-- per member per stage, forever: a member is told to
-- try a mock once, and the full paper once, not on a
-- loop.
-- Both written and read by the bot's service role only;
-- RLS on with no policies, like reaction_targets.
create table if not exists public.group_updates (
  chat_id bigint not null,
  update_on date not null,
  primary key (chat_id, update_on)
);
alter table public.group_updates enable row level security;

create table if not exists public.group_stage_claims (
  chat_id bigint not null,
  telegram_id bigint not null,
  stage text not null,
  primary key (chat_id, telegram_id, stage)
);
alter table public.group_stage_claims enable row level security;
