-- mobsters-enterpise: atomic per-player per-round deposit cap reservations for custodial deposits.
-- Additive only. Server-only (service role) access.

create table if not exists public.me_deposit_reservations (
  id bigint generated always as identity primary key,
  wallet_address text not null check (wallet_address ~ '^G[A-Z2-7]{55}$'),
  round_id integer not null check (round_id >= 0),
  amount_stroops numeric(20, 0) not null check (amount_stroops > 0),
  google_user_id uuid not null,
  idempotency_key text not null check (idempotency_key ~ '^[A-Za-z0-9_-]{8,64}$'),
  state text not null default 'reserved' check (state in ('reserved', 'confirmed', 'released')),
  created_at timestamptz not null default now(),
  unique (google_user_id, idempotency_key)
);

create index if not exists me_deposit_reservations_wallet_round_idx
  on public.me_deposit_reservations (wallet_address, round_id) where state = 'reserved';

alter table public.me_deposit_reservations enable row level security;
revoke all on public.me_deposit_reservations from anon, authenticated;

-- Atomically checks the $1,000 round cap and reserves the amount.
-- A transaction-scoped advisory lock keyed by (wallet, round) serializes concurrent reservations,
-- so concurrent deposits with different idempotency keys cannot both pass the check.
-- p_chain_total is the deposit total observed from contract events (stroops).
-- Returns: 'reserved', 'already_reserved', 'over_cap', or 'invalid'.
create or replace function public.me_reserve_custodial_deposit(
  p_wallet text,
  p_round integer,
  p_amount numeric,
  p_google uuid,
  p_idem text,
  p_chain_total numeric,
  p_cap numeric
) returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_logged numeric;
  v_reserved numeric;
  v_existing text;
begin
  if p_wallet is null or p_wallet !~ '^G[A-Z2-7]{55}$' or p_round is null or p_round < 0
     or p_amount is null or p_amount <= 0 or p_cap is null or p_cap <= 0
     or p_google is null or p_idem is null or p_idem !~ '^[A-Za-z0-9_-]{8,64}$' then
    return 'invalid';
  end if;

  perform pg_advisory_xact_lock(hashtext('me_deposit:' || p_wallet || ':' || p_round::text));

  select state into v_existing from public.me_deposit_reservations
    where google_user_id = p_google and idempotency_key = p_idem;
  if found and v_existing <> 'released' then
    return 'already_reserved';
  end if;

  select coalesce(sum(amount_stroops), 0) into v_logged
    from public.me_deposit_log where wallet_address = p_wallet and round_id = p_round;
  select coalesce(sum(amount_stroops), 0) into v_reserved
    from public.me_deposit_reservations
    where wallet_address = p_wallet and round_id = p_round and state = 'reserved';

  if greatest(v_logged, coalesce(p_chain_total, 0)) + v_reserved + p_amount > p_cap then
    return 'over_cap';
  end if;

  if v_existing = 'released' then
    -- A retry of an expired attempt re-reserves the same key after a fresh cap check.
    update public.me_deposit_reservations
      set state = 'reserved', amount_stroops = p_amount, round_id = p_round, wallet_address = p_wallet, created_at = now()
      where google_user_id = p_google and idempotency_key = p_idem;
  else
    insert into public.me_deposit_reservations (wallet_address, round_id, amount_stroops, google_user_id, idempotency_key)
      values (p_wallet, p_round, p_amount, p_google, p_idem);
  end if;
  return 'reserved';
end;
$$;

-- Settles a reservation: confirmed deposits are written to me_deposit_log in the same transaction.
create or replace function public.me_settle_custodial_deposit(
  p_google uuid,
  p_idem text,
  p_confirmed boolean
) returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r public.me_deposit_reservations%rowtype;
begin
  select * into r from public.me_deposit_reservations
    where google_user_id = p_google and idempotency_key = p_idem for update;
  if not found then return 'missing'; end if;
  if r.state <> 'reserved' then return r.state; end if;
  if p_confirmed then
    insert into public.me_deposit_log (wallet_address, round_id, amount_stroops)
      values (r.wallet_address, r.round_id, r.amount_stroops);
    update public.me_deposit_reservations set state = 'confirmed' where id = r.id;
    return 'confirmed';
  end if;
  update public.me_deposit_reservations set state = 'released' where id = r.id;
  return 'released';
end;
$$;

revoke all on function public.me_reserve_custodial_deposit(text, integer, numeric, uuid, text, numeric, numeric) from public, anon, authenticated;
revoke all on function public.me_settle_custodial_deposit(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.me_reserve_custodial_deposit(text, integer, numeric, uuid, text, numeric, numeric) to service_role;
grant execute on function public.me_settle_custodial_deposit(uuid, text, boolean) to service_role;
