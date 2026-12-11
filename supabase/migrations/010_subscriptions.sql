-- Abonnemang och andra återkommande betalningar.
--
-- Appen hittar dem själv i transaktionerna (supabase/functions/_shared/recurring.js).
-- Den här tabellen sparar bara det ni har bestämt om dem:
--   status 'confirmed': ett bekräftat abonnemang, eller ett som lagts till för hand
--   status 'ignored':   inte ett abonnemang, föreslå det inte igen
-- pattern är säljarnamnet som dragningarna känns igen på, på samma sätt som i rules.
-- interval, amount (ören, positivt) och next_date används för abonnemang som inte
-- har dragits än, t.ex. en årsavgift. Har dragningar hittats går de före.
-- Appen fungerar utan tabellen, men då går det inte att bekräfta eller dölja något.

create table if not exists public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  pattern text not null unique check (pattern = lower(trim(pattern)) and pattern <> ''),
  name text not null,
  status text not null default 'confirmed' check (status in ('confirmed', 'ignored')),
  interval text check (interval in ('weekly', 'monthly', 'quarterly', 'yearly')),
  amount bigint check (amount > 0),
  next_date date,
  created_at timestamptz not null default now()
);

alter table public.subscriptions enable row level security;
create policy "members all subscriptions" on public.subscriptions for all using (public.is_member()) with check (public.is_member());
