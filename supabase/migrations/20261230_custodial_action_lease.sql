-- mobsters-enterpise: lease tracking for custodial idempotency records.
-- Additive only: new nullable/defaulted columns, no data rewritten.

alter table public.me_custodial_actions add column if not exists updated_at timestamptz not null default now();
alter table public.me_custodial_actions add column if not exists valid_until timestamptz;
alter table public.me_custodial_actions add column if not exists attempts smallint not null default 1;
