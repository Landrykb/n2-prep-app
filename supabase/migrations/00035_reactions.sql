-- Reactions that teach (issue #53, owner 2026-12-23): a
-- Telegram reaction on a Yonde message is a learning
-- action. The bot records what each message it sends IS
-- (reaction_targets), and every reaction it acts on is
-- claimed once in reaction_actions, so one person, one
-- message, one emoji can never act twice. Group join
-- briefings are claimed in group_briefings so the welcome
-- posts once per group. The bot's service role is the
-- only writer, so RLS is on with no policies (the 00033
-- pattern).

create table if not exists public.reaction_targets (
  chat_id bigint not null,
  message_id int not null,
  kind text not null check (kind in ('card', 'passage', 'round')),
  ref text not null,
  owner_user_id uuid,
  created_at timestamptz not null default now(),
  primary key (chat_id, message_id)
);

create table if not exists public.reaction_actions (
  chat_id bigint not null,
  message_id int not null,
  user_id bigint not null,
  emoji text not null,
  applied boolean not null default true,
  created_at timestamptz not null default now(),
  unique (chat_id, message_id, user_id, emoji)
);

create index if not exists reaction_actions_target_idx
  on public.reaction_actions (chat_id, message_id);

create table if not exists public.group_briefings (
  chat_id bigint primary key,
  created_at timestamptz not null default now()
);

alter table public.reaction_targets enable row level security;
alter table public.reaction_actions enable row level security;
alter table public.group_briefings enable row level security;
