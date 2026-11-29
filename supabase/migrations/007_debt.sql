-- Skuld: var och en kan låna från de gemensamma pengarna och se vad hen är skyldig.
--
-- En skuldhink (kind 'debt') har en ägare men innehåller inga pengar. Ett lån är en
-- vanlig flytt från Att fördela eller en gemensam hink till ägarens egen hink, och en
-- återbetalning är en flytt tillbaka. Flytten pekar ut skuldhinken i debt_bucket och
-- säger i debt_kind om skulden ökar ('loan') eller minskar ('repay').
-- Skulden = summan av lånen − summan av återbetalningarna.

alter table public.buckets drop constraint if exists buckets_kind_check;
alter table public.buckets add constraint buckets_kind_check check (kind in ('spending', 'savings', 'personal', 'debt'));

alter table public.transfers add column if not exists debt_bucket uuid references public.buckets on delete set null;
alter table public.transfers add column if not exists debt_kind text check (debt_kind in ('loan', 'repay'));
alter table public.transfers drop constraint if exists transfers_debt_pair;
alter table public.transfers add constraint transfers_debt_pair check ((debt_bucket is null) = (debt_kind is null));

-- Pengar flyttas aldrig till eller från en skuldhink, och debt_bucket måste vara en skuldhink.
create or replace function public.transfers_check_debt() returns trigger
language plpgsql as $$
begin
  if exists (select 1 from public.buckets where id in (new.from_bucket, new.to_bucket) and kind = 'debt') then
    raise exception 'Det går inte att flytta pengar till eller från en skuldhink';
  end if;
  if new.debt_bucket is not null and not exists (select 1 from public.buckets where id = new.debt_bucket and kind = 'debt') then
    raise exception 'debt_bucket måste vara en skuldhink';
  end if;
  return new;
end;
$$;

drop trigger if exists transfers_check_debt on public.transfers;
create trigger transfers_check_debt before insert or update on public.transfers
  for each row execute function public.transfers_check_debt();

-- En skuldhink per medlem, sist bland hinkarna.
insert into public.buckets (name, icon, kind, owner_id, sort_order)
select 'Skuld', '🧾', 'debt', m.user_id,
       (select coalesce(max(sort_order), 0) from public.buckets) + row_number() over (order by m.created_at)
from public.members m
where not exists (select 1 from public.buckets b where b.kind = 'debt' and b.owner_id = m.user_id and not b.archived);
