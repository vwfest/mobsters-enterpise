-- mobsters-enterpise step 3, slice 1: server-held Stellar TESTNET accounts for Google-only players.
-- Additive only. Secrets are stored only as AES-256-GCM ciphertext; the plaintext secret never reaches the database.

create table if not exists public.me_custodial_accounts (
  google_user_id uuid primary key,
  public_key text not null unique check (public_key ~ '^G[A-Z2-7]{55}$'),
  enc_secret text not null check (char_length(enc_secret) between 40 and 512),
  iv text not null check (iv ~ '^[A-Za-z0-9_-]{16}$'),
  key_version smallint not null check (key_version between 1 and 32767),
  network text not null default 'testnet' check (network = 'testnet'),
  funded_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.me_custodial_accounts enable row level security;
revoke all on public.me_custodial_accounts from anon, authenticated;
