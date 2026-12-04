// Bibelläsning: vilka kapitel man har läst. Kapitelindelningen följer Bibel 2000
// (Joel har 4 kapitel och Malaki 3). Samma antal kapitel finns i 008_bible.sql,
// som kontrollerar det som sparas.

/** Korta namn till rutnätet med böcker, i samma ordning som BOOKS. */
const ABBR = `1Mo 2Mo 3Mo 4Mo 5Mo Jos Dom Rut 1Sa 2Sa 1Kn 2Kn 1Kr 2Kr Esr Neh Est Job Ps Ord Pre Höv Jes Jer Kla Hes Dan Hos Joe Am Ob Jon Mik Nah Hab Sef Hag Sak Mal Mat Mar Luk Joh Apg Rom 1Ko 2Ko Gal Ef Fil Kol 1Th 2Th 1Ti 2Ti Tit Flm Heb Jak 1Pe 2Pe 1Jo 2Jo 3Jo Jud Upp`.split(" ");

export const BOOKS = [
  ["1 Mosebok", "1 Mos", 50],
  ["2 Mosebok", "2 Mos", 40],
  ["3 Mosebok", "3 Mos", 27],
  ["4 Mosebok", "4 Mos", 36],
  ["5 Mosebok", "5 Mos", 34],
  ["Josua", "Jos", 24],
  ["Domarboken", "Dom", 21],
  ["Rut", "Rut", 4],
  ["1 Samuelsboken", "1 Sam", 31],
  ["2 Samuelsboken", "2 Sam", 24],
  ["1 Kungaboken", "1 Kung", 22],
  ["2 Kungaboken", "2 Kung", 25],
  ["1 Krönikeboken", "1 Krön", 29],
  ["2 Krönikeboken", "2 Krön", 36],
  ["Esra", "Esra", 10],
  ["Nehemja", "Neh", 13],
  ["Ester", "Est", 10],
  ["Job", "Job", 42],
  ["Psaltaren", "Ps", 150],
  ["Ordspråksboken", "Ords", 31],
  ["Predikaren", "Pred", 12],
  ["Höga visan", "Höga v", 8],
  ["Jesaja", "Jes", 66],
  ["Jeremia", "Jer", 52],
  ["Klagovisorna", "Klag", 5],
  ["Hesekiel", "Hes", 48],
  ["Daniel", "Dan", 12],
  ["Hosea", "Hos", 14],
  ["Joel", "Joel", 4],
  ["Amos", "Am", 9],
  ["Obadja", "Ob", 1],
  ["Jona", "Jona", 4],
  ["Mika", "Mika", 7],
  ["Nahum", "Nah", 3],
  ["Habackuk", "Hab", 3],
  ["Sefanja", "Sef", 3],
  ["Haggai", "Hag", 2],
  ["Sakarja", "Sak", 14],
  ["Malaki", "Mal", 3],
  ["Matteusevangeliet", "Matt", 28],
  ["Markusevangeliet", "Mark", 16],
  ["Lukasevangeliet", "Luk", 24],
  ["Johannesevangeliet", "Joh", 21],
  ["Apostlagärningarna", "Apg", 28],
  ["Romarbrevet", "Rom", 16],
  ["1 Korinthierbrevet", "1 Kor", 16],
  ["2 Korinthierbrevet", "2 Kor", 13],
  ["Galaterbrevet", "Gal", 6],
  ["Efesierbrevet", "Ef", 6],
  ["Filipperbrevet", "Fil", 4],
  ["Kolosserbrevet", "Kol", 4],
  ["1 Thessalonikerbrevet", "1 Thess", 5],
  ["2 Thessalonikerbrevet", "2 Thess", 3],
  ["1 Timotheosbrevet", "1 Tim", 6],
  ["2 Timotheosbrevet", "2 Tim", 4],
  ["Titusbrevet", "Tit", 3],
  ["Filemonbrevet", "Filem", 1],
  ["Hebreerbrevet", "Hebr", 13],
  ["Jakobsbrevet", "Jak", 5],
  ["1 Petrusbrevet", "1 Petr", 5],
  ["2 Petrusbrevet", "2 Petr", 3],
  ["1 Johannesbrevet", "1 Joh", 5],
  ["2 Johannesbrevet", "2 Joh", 1],
  ["3 Johannesbrevet", "3 Joh", 1],
  ["Judasbrevet", "Jud", 1],
  ["Uppenbarelseboken", "Upp", 22],
].map(([name, short, chapters], i) => ({ id: i + 1, name, short, abbr: ABBR[i], chapters, testament: i < 39 ? "ot" : "nt" }));

export const bookById = (id) => BOOKS[id - 1];
export const TOTAL_CHAPTERS = BOOKS.reduce((a, b) => a + b.chapters, 0);
export const TESTAMENTS = [
  { id: "ot", name: "Gamla testamentet" },
  { id: "nt", name: "Nya testamentet" },
].map((t) => ({ ...t, total: BOOKS.filter((b) => b.testament === t.id).reduce((a, b) => a + b.chapters, 0) }));

/** "1 Mos 3" eller "1 Mos 3–5". */
export function chapterLabel(bookId, from, to = from) {
  const b = bookById(bookId);
  if (b.chapters === 1) return b.short;
  return `${b.short} ${from}${to > from ? `–${to}` : ""}`;
}

/** Kapitlen som "1 Mos 3–5, Matt 1", i läsordning. */
export function chapterList(reads) {
  const sorted = [...reads].sort((a, b) => a.book - b.book || a.chapter - b.chapter);
  const parts = [];
  for (const r of sorted) {
    const last = parts[parts.length - 1];
    if (last && last.book === r.book && last.to + 1 === r.chapter) last.to = r.chapter;
    else parts.push({ book: r.book, from: r.chapter, to: r.chapter });
  }
  // Samma bok igen skrivs utan boknamn: "2 Mos 26–29, 31–35".
  return parts
    .map((p, i) => {
      const label = chapterLabel(p.book, p.from, p.to);
      return parts[i - 1]?.book === p.book ? label.slice(bookById(p.book).short.length + 1) : label;
    })
    .join(", ");
}

/** Hur mycket som är läst, totalt, per testamente och per bok. */
export function bibleProgress(reads) {
  const perBook = new Map(BOOKS.map((b) => [b.id, new Set()]));
  for (const r of reads) perBook.get(r.book)?.add(r.chapter);
  const count = (books) => books.reduce((a, b) => a + perBook.get(b.id).size, 0);
  return {
    read: count(BOOKS),
    total: TOTAL_CHAPTERS,
    testaments: TESTAMENTS.map((t) => ({ ...t, read: count(BOOKS.filter((b) => b.testament === t.id)) })),
    book: (id) => perBook.get(id),
  };
}

/**
 * Nästa kapitel att läsa: det första olästa efter det man senast bockade i,
 * i Bibelns ordning och runt till början. Null när allt är läst.
 */
export function nextChapter(reads) {
  const done = new Set(reads.map((r) => `${r.book}|${r.chapter}`));
  const all = BOOKS.flatMap((b) => Array.from({ length: b.chapters }, (_, i) => ({ book: b.id, chapter: i + 1 })));
  const latest = [...reads].sort((a, b) => (a.created_at || "").localeCompare(b.created_at || "") || a.book - b.book || a.chapter - b.chapter).pop();
  const start = latest ? all.findIndex((c) => c.book === latest.book && c.chapter === latest.chapter) + 1 : 0;
  for (let i = 0; i < all.length; i++) {
    const c = all[(start + i) % all.length];
    if (!done.has(`${c.book}|${c.chapter}`)) return c;
  }
  return null;
}
