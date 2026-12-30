-- mobsters-enterpise: lock down older live-sync tables.
-- The browser never reads these tables directly; only the server APIs (/api/presence, /api/attacks)
-- read and write them with the service role key, and they return opaque ids instead of addresses.
-- Removes public read access for anon/authenticated. Service role bypasses RLS and is unaffected.

drop policy if exists me_presence_public_select on public.me_presence;
drop policy if exists me_attacks_public_select on public.me_attacks;
revoke all on public.me_presence from anon, authenticated;
revoke all on public.me_attacks from anon, authenticated;
alter table public.me_presence enable row level security;
alter table public.me_attacks enable row level security;
