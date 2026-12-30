-- mobsters-enterpise: atomic, explicit merge of a duplicate Google profile into a wallet profile.
-- Apply before deploying the single-profile code. No funds or custodial keys are changed.

create table if not exists public.me_retired_profiles (
  retired_player_uid uuid primary key,
  username text not null,
  username_key text not null unique check (username_key = lower(username)),
  original_created_at timestamptz not null,
  google_user_id uuid not null,
  survived_player_uid uuid not null,
  retired_at timestamptz not null default now()
);
alter table public.me_retired_profiles enable row level security;
revoke all on public.me_retired_profiles from public, anon, authenticated;
grant select, insert on public.me_retired_profiles to service_role;

-- Identity writes are rare. Serialize them so a merge cannot interleave with linking or claiming.
create or replace function public.me_lock_identity_writes() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform pg_advisory_xact_lock(740231, 1);
  return null;
end;
$$;
drop trigger if exists me_identity_write_lock on public.me_usernames;
create trigger me_identity_write_lock before insert or update or delete on public.me_usernames
for each statement execute function public.me_lock_identity_writes();

create or replace function public.me_protect_retired_username() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if exists (select 1 from public.me_retired_profiles r where r.username_key = new.username_key) then
    raise unique_violation using message = 'That username is retired.';
  end if;
  return new;
end;
$$;
drop trigger if exists me_retired_username_guard on public.me_usernames;
create trigger me_retired_username_guard before insert or update of username_key on public.me_usernames
for each row execute function public.me_protect_retired_username();

-- Both arguments come only from server-verified sessions.
create or replace function public.me_merge_google_profile(p_google uuid, p_wallet text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  g public.me_usernames%rowtype;
  w public.me_usernames%rowtype;
begin
  if p_google is null or p_wallet is null or p_wallet !~ '^G[A-Z2-7]{55}$' then
    return jsonb_build_object('status', 'invalid');
  end if;

  perform pg_advisory_xact_lock(740231, 1);

  select * into g from public.me_usernames where google_user_id = p_google for update;
  select * into w from public.me_usernames where wallet_address = p_wallet for update;

  if g.player_uid is not null and w.player_uid is not null and g.player_uid = w.player_uid then
    return jsonb_build_object('status', 'already_linked', 'username', w.username);
  end if;
  if g.player_uid is null then
    return jsonb_build_object('status', 'no_duplicate');
  end if;
  if g.wallet_address is not null then
    return jsonb_build_object('status', 'google_linked');
  end if;
  if w.player_uid is not null and w.google_user_id is not null then
    return jsonb_build_object('status', 'wallet_linked');
  end if;

  -- Do not retire a profile while a recent custodial move or starter-pack send is unresolved.
  if exists (
    select 1 from public.me_custodial_actions a
    where a.google_user_id = p_google and a.status = 'pending'
      and a.updated_at > now() - interval '3 minutes'
  ) or exists (
    select 1 from public.me_starter_packs s
    where s.google_user_id = p_google and s.status = 'reserved'
      and s.updated_at > now() - interval '3 minutes'
  ) then
    return jsonb_build_object('status', 'pending');
  end if;

  -- Legacy wallet players may never have chosen a username. Attach their wallet and
  -- keep the only existing username; the custodial account becomes dormant because the row is linked.
  if w.player_uid is null then
    update public.me_usernames set wallet_address = p_wallet where player_uid = g.player_uid;
    return jsonb_build_object('status', 'merged', 'username', g.username, 'retired_username', null);
  end if;

  insert into public.me_retired_profiles
    (retired_player_uid, username, username_key, original_created_at, google_user_id, survived_player_uid)
  values
    (g.player_uid, g.username, g.username_key, g.created_at, p_google, w.player_uid);

  delete from public.me_usernames where player_uid = g.player_uid;
  update public.me_usernames set google_user_id = p_google where player_uid = w.player_uid;

  return jsonb_build_object('status', 'merged', 'username', w.username, 'retired_username', g.username);
end;
$$;

revoke all on function public.me_lock_identity_writes() from public, anon, authenticated;
revoke all on function public.me_protect_retired_username() from public, anon, authenticated;
revoke all on function public.me_merge_google_profile(uuid, text) from public, anon, authenticated;
grant execute on function public.me_merge_google_profile(uuid, text) to service_role;
