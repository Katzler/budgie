-- Bibelläsning: bocka i vilka kapitel i Bibeln man har läst.
--
-- En rad per läst kapitel och person. read_on är dagen det lästes, eller null om det
-- bockades i som "läst tidigare". Ett kapitel som bockas i som läst idag bockar också
-- i dagens dag i ägarens bibel-quest (quests.bible). Ändringar sker bara via
-- set_bible_read, som kontrollerar bok och kapitel.

alter table public.quests add column if not exists bible boolean not null default false;
update public.quests set bible = true where icon = '📖' or title ilike '%bibel%';

create table public.bible_reads (
  owner_id uuid not null references public.members (user_id) on delete cascade,
  book smallint not null check (book between 1 and 66),
  chapter smallint not null check (chapter >= 1),
  read_on date,
  created_at timestamptz not null default now(),
  primary key (owner_id, book, chapter)
);

alter table public.bible_reads enable row level security;
create policy "members read bible reads" on public.bible_reads for select using (public.is_member());

/** Antal kapitel i varje bok, i Bibelns ordning (Bibel 2000). Samma som js/bible.js. */
create or replace function public.bible_chapters(p_book int)
returns int language sql immutable as $$
  select (array[
    50, 40, 27, 36, 34, 24, 21, 4, 31, 24, 22, 25, 29, 36, 10, 13, 10, 42, 150, 31,
    12, 8, 66, 52, 5, 48, 12, 14, 4, 9, 1, 4, 7, 3, 3, 3, 2, 14, 3,
    28, 16, 24, 21, 28, 16, 16, 13, 6, 6, 4, 4, 5, 3, 6, 4, 3, 1, 13, 5, 5, 3, 5, 1, 1, 1, 22
  ])[p_book]
$$;

/**
 * Bockar i eller ur kapitel i en bok. p_earlier: läst någon gång tidigare, inte idag.
 * Läst idag bockar också i dagens dag i ägarens bibel-quests.
 */
create or replace function public.set_bible_read(p_book int, p_chapters int[], p_done boolean, p_earlier boolean default false)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  max_chapter int := bible_chapters(p_book);
begin
  if not exists (select 1 from members where user_id = me) then raise exception 'Du är inte med i hushållet'; end if;
  if max_chapter is null then raise exception 'Boken finns inte'; end if;
  if coalesce(array_length(p_chapters, 1), 0) = 0 then return; end if;
  if exists (select 1 from unnest(p_chapters) c where c is null or c < 1 or c > max_chapter) then
    raise exception 'Kapitlet finns inte';
  end if;

  if not p_done then
    delete from bible_reads where owner_id = me and book = p_book and chapter = any (p_chapters);
    return;
  end if;

  insert into bible_reads (owner_id, book, chapter, read_on)
    select me, p_book, c, case when p_earlier then null else quest_today() end from unnest(p_chapters) c
    on conflict do nothing;

  if not p_earlier then
    insert into quest_checks (quest_id, day)
      select id, quest_today() from quests where owner_id = me and bible and kind = 'streak' and not archived
      on conflict do nothing;
  end if;
end $$;

revoke execute on function public.set_bible_read(int, int[], boolean, boolean) from public, anon;
grant execute on function public.set_bible_read(int, int[], boolean, boolean) to authenticated;
