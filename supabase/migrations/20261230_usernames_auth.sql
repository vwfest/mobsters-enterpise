-- mobsters-enterpise: required usernames + wallet challenge-response sessions.
-- Additive only: no existing table, column, or row is dropped or rewritten.

create table if not exists public.me_usernames (
  wallet_address text primary key check (wallet_address ~ '^G[A-Z2-7]{55}$'),
  username text not null check (username ~ '^[A-Za-z0-9_]{3,20}$'),
  username_key text not null unique check (username_key = lower(username)),
  created_at timestamptz not null default now()
);

create table if not exists public.me_auth_nonces (
  nonce_hash text primary key check (nonce_hash ~ '^[0-9a-f]{64}$'),
  wallet_address text not null check (wallet_address ~ '^G[A-Z2-7]{55}$'),
  message text not null check (char_length(message) <= 1024),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists me_auth_nonces_expires_idx on public.me_auth_nonces (expires_at);

-- Server-only access: RLS on, no policies, and no grants to anon/authenticated.
alter table public.me_usernames enable row level security;
alter table public.me_auth_nonces enable row level security;
revoke all on public.me_usernames from anon, authenticated;
revoke all on public.me_auth_nonces from anon, authenticated;
