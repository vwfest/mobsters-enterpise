-- mobsters-enterpise step 3, slice 3: idempotency records for custodial Testnet actions.
-- Additive only. Server-only access.

create table if not exists public.me_custodial_actions (
  google_user_id uuid not null,
  idempotency_key text not null check (idempotency_key ~ '^[A-Za-z0-9_-]{8,64}$'),
  request_hash text not null check (request_hash ~ '^[0-9a-f]{64}$'),
  action text not null check (char_length(action) <= 32),
  status text not null default 'pending' check (status in ('pending', 'submitted', 'failed')),
  tx_hash text check (tx_hash is null or tx_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  primary key (google_user_id, idempotency_key)
);

alter table public.me_custodial_actions enable row level security;
revoke all on public.me_custodial_actions from anon, authenticated;
