-- Group mode (issue #47, owner 2026-12-15): add Yonde to a
-- Telegram group; when a card is sent everybody answers and
-- the group gets a scoreboard. Rounds and cumulative scores
-- live here; the bot's service role is the only writer, so
-- RLS is on with no policies.
create table if not exists public.group_quiz_rounds (
  id uuid primary key default gen_random_uuid(),
  chat_id bigint not null,
  kanji text not null,
  options jsonb not null,
  correct_index int not null,
  message_id bigint,
  starter_id bigint,
  answers jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists group_quiz_rounds_chat_active
  on public.group_quiz_rounds (chat_id, active, created_at desc);

create table if not exists public.group_scores (
  chat_id bigint not null,
  telegram_id bigint not null,
  display_name text not null default '',
  correct int not null default 0,
  total int not null default 0,
  updated_at timestamptz not null default now(),
  primary key (chat_id, telegram_id)
);

alter table public.group_quiz_rounds enable row level security;
alter table public.group_scores enable row level security;
