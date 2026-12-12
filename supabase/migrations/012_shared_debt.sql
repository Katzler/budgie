-- Skuld blir en gemensam hink.
--
-- 007 gav varje medlem en egen skuldhink. Bara en av dem används, så den blir
-- gemensam (privat hink utan ägare, som syns för båda) och de oanvända tas bort.
-- En hink räknas som använd om den har köp, flyttar, påfyllningar eller regler.
-- Används ingen behålls den som ligger först. Används flera ändras ingenting.

do $$
declare
  debts uuid[];
  used uuid[];
  keep uuid;
begin
  select array_agg(id order by sort_order, created_at) into debts
  from public.buckets
  where name = 'Skuld' and kind = 'personal' and owner_id is not null and not archived;

  if debts is null then
    return;
  end if;

  select array_agg(b order by o) into used
  from unnest(debts) with ordinality as d(b, o)
  where exists (select 1 from public.transactions where bucket_id = b)
     or exists (select 1 from public.transfers where b in (from_bucket, to_bucket))
     or exists (select 1 from public.allocations where bucket_id = b)
     or exists (select 1 from public.rules where bucket_id = b);

  if coalesce(array_length(used, 1), 0) > 1 then
    raise notice 'Flera skuldhinkar används, så ingen ändras. Slå ihop dem för hand.';
    return;
  end if;

  keep := coalesce(used[1], debts[1]);

  -- De oanvända har inget saldo, så de kan arkiveras utan att något flyttas.
  update public.buckets set archived = true where id = any (debts) and id <> keep;
  update public.buckets set owner_id = null where id = keep;
end;
$$;
