-- mobsters-enterpise: lease recovery for starter packs whose send ended with an unknown result.
-- Additive only.

alter table public.me_starter_packs add column if not exists valid_until timestamptz;
