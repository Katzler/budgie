-- Investeringshinkar.
--
-- En hink med invest = true (t.ex. Lysa) tar emot överföringar till ett investeringskonto.
-- Saldot räknas som för alla andra hinkar, men appen visar vad som investerats i år
-- i stället för ett saldo, och färgar den aldrig röd när mer än planerat har satts in.

alter table public.buckets add column if not exists invest boolean not null default false;
