-- mobsters-enterpise: starter packs (100 Test USDC, one per Google account, global daily cap).
-- Additive only. Server-only access.

create table if not exists public.me_starter_packs (
  google_user_id uuid primary key,
  recipient text not null check (recipient ~ '^G[A-Z2-7]{55}$'),
  recipient_kind text not null check (recipient_kind in ('custodial', 'wallet')),
  amount_stroops bigint not null default 1000000000 check (amount_stroops = 1000000000),
  day date not null default ((now() at time zone 'utc')::date),
  status text not null default 'reserved' check (status in ('reserved', 'sent', 'failed')),
  tx_hash text check (tx_hash is null or tx_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists me_starter_packs_day_idx on public.me_starter_packs (day) where status <> 'failed';

alter table public.me_starter_packs enable row level security;
revoke all on public.me_starter_packs from anon, authenticated;

-- Atomically enforces: one pack per Google account (primary key) and p_daily_cap new packs per UTC day.
-- A failed pack does not count toward the daily cap and may be retried by the same account.
-- Returns 'reserved', 'already_claimed', 'daily_cap', or 'invalid'.
create or replace function public.me_reserve_starter_pack(
  p_google uuid,
  p_recipient text,
  p_kind text,
  p_daily_cap integer
) returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_day date := (now() at time zone 'utc')::date;
  v_status text;
  v_count integer;
begin
  if p_google is null or p_recipient is null or p_recipient !~ '^G[A-Z2-7]{55}$'
     or p_kind is null or p_kind not in ('custodial', 'wallet') or p_daily_cap is null or p_daily_cap < 0 then
    return 'invalid';
  end if;
  perform pg_advisory_xact_lock(hashtext('me_starter_pack:' || v_day::text));

  select status into v_status from public.me_starter_packs where google_user_id = p_google for update;
  if found and v_status <> 'failed' then
    return 'already_claimed';
  end if;

  select count(*) into v_count from public.me_starter_packs where day = v_day and status <> 'failed';
  if v_count >= p_daily_cap then
    return 'daily_cap';
  end if;

  if v_status = 'failed' then
    update public.me_starter_packs
      set status = 'reserved', recipient = p_recipient, recipient_kind = p_kind, day = v_day, tx_hash = null, updated_at = now()
      where google_user_id = p_google;
  else
    insert into public.me_starter_packs (google_user_id, recipient, recipient_kind, day)
      values (p_google, p_recipient, p_kind, v_day);
  end if;
  return 'reserved';
end;
$$;

revoke all on function public.me_reserve_starter_pack(uuid, text, text, integer) from public, anon, authenticated;
grant execute on function public.me_reserve_starter_pack(uuid, text, text, integer) to service_role;
