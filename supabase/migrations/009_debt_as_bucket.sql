-- Skuld blir en vanlig hink.
--
-- Skuldhinkarna från 007 hängde ihop med Att fördela: köp i dem drogs från Att fördela
-- och flyttar pekade ut dem i debt_bucket. Nu är de vanliga privata hinkar med saldo,
-- som fylls på och tar emot köp och flyttar som alla andra.
-- Köp som redan ligger i Skuld räknas från och med nu mot hinkens eget saldo.

drop trigger if exists transfers_check_debt on public.transfers;
drop function if exists public.transfers_check_debt();

alter table public.transfers drop constraint if exists transfers_debt_pair;
alter table public.transfers drop column if exists debt_kind;
alter table public.transfers drop column if exists debt_bucket;

update public.buckets set kind = 'personal' where kind = 'debt';

alter table public.buckets drop constraint if exists buckets_kind_check;
alter table public.buckets add constraint buckets_kind_check check (kind in ('spending', 'savings', 'personal'));
