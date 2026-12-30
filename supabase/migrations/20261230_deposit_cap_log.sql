
-- Website-only $1,000 per-player per-round deposit cap: server-side fallback record.
-- Additive only; nothing existing is dropped or rewritten.
create table if not exists public.me_deposit_log (
  id bigint generated always as identity primary key,
  wallet_address text not null check (wallet_address ~ '^G[A-Z2-7]{55}$'),
  round_id integer not null check (round_id >= 1),
  amount_stroops bigint not null check (amount_stroops > 0 and amount_stroops <= 10000000000),
  created_at timestamptz not null default now()
);
create index if not exists me_deposit_log_wallet_round_idx on public.me_deposit_log (wallet_address, round_id);
alter table public.me_deposit_log enable row level security;
revoke all on public.me_deposit_log from anon, authenticated;
