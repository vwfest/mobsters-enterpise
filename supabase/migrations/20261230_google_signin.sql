-- mobsters-enterpise step 2: Google sign-in via Supabase Auth, linked to usernames.
-- Additive: existing username rows are preserved. The primary key moves from wallet_address
-- to a surrogate player_uid so Google-only players (no wallet yet) can own a username.

alter table public.me_usernames add column if not exists player_uid uuid not null default gen_random_uuid();
alter table public.me_usernames add column if not exists google_user_id uuid;

do $$
begin
  if exists (
    select 1 from pg_constraint
    where conrelid = 'public.me_usernames'::regclass and contype = 'p'
      and pg_get_constraintdef(oid) like '%wallet_address%'
  ) then
    alter table public.me_usernames drop constraint me_usernames_pkey;
    alter table public.me_usernames add constraint me_usernames_pkey primary key (player_uid);
  end if;
end $$;

alter table public.me_usernames alter column wallet_address drop not null;

create unique index if not exists me_usernames_wallet_uidx on public.me_usernames (wallet_address) where wallet_address is not null;
create unique index if not exists me_usernames_google_uidx on public.me_usernames (google_user_id) where google_user_id is not null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'me_usernames_owner_chk') then
    alter table public.me_usernames add constraint me_usernames_owner_chk
      check (wallet_address is not null or google_user_id is not null);
  end if;
end $$;
