// Påhittad data för demoläget, så att appen går att prova utan Supabase.
import { periodFor, periodStartOf, toISODate, todayInSweden, parseISODate } from "../supabase/functions/_shared/budget.js";
import { defaultRulesFor } from "../supabase/functions/_shared/categorize.js";

export function demoSeed() {
  const today = todayInSweden();
  const startDay = 25;
  const current = periodFor(today, startDay);
  const [cy, cm] = current.key.split("-").map(Number);
  const previousStart = periodStartOf(cy, cm - 2, startDay);
  const daysAgo = (n) => {
    const d = parseISODate(today);
    d.setDate(d.getDate() - n);
    return toISODate(d);
  };
  let n = 0;
  const id = (p) => `${p}-${++n}`;

  const members = [
    { user_id: "u-jack", name: "Jack" },
    { user_id: "u-partner", name: "Partner" },
  ];

  const bucketDefs = [
    ["Räkningar", "🧾", "savings", null, 1850000],
    ["Livsmedel", "🛒", "spending", null, 700000],
    ["Skönhet", "🧴", "spending", null, 150000],
    ["Transport", "🚇", "spending", null, 180000],
    ["Lyx", "🍷", "spending", null, 250000],
    ["Presenter", "🎁", "savings", null, 80000],
    ["Resa", "✈️", "savings", null, 300000],
    ["Oregelbundet", "🔧", "savings", null, 150000],
    ["Buffert", "🛟", "savings", null, 1000000],
    ["Lysa", "📈", "savings", null, 200000],
    ["Jacks pengar", "🧢", "personal", "u-jack", 150000],
    ["Partners pengar", "👜", "personal", "u-partner", 150000],
    ["Quests", "🏆", "personal", "u-jack", 200000],
  ];
  const buckets = bucketDefs.map(([name, icon, kind, owner_id, monthly_amount], i) => ({
    id: id("b"),
    name,
    icon,
    kind,
    owner_id,
    monthly_amount,
    cap_amount: name === "Buffert" ? 10000000 : null,
    overflow_rank: name === "Buffert" ? 1 : null,
    invest: name === "Lysa",
    sort_order: i,
    archived: false,
    created_at: `${previousStart}T08:00:00.000Z`,
  }));
  const B = Object.fromEntries(buckets.map((b) => [b.name, b.id]));

  const allocations = [];
  for (const start of [previousStart, current.start]) {
    for (const b of buckets) allocations.push({ id: id("a"), bucket_id: b.id, period_start: start, source: "base", amount: b.monthly_amount });
  }

  const tx = (date, amount, description, bucket, extra = {}) => ({
    id: id("t"),
    external_id: null,
    date,
    amount,
    description,
    counterparty: null,
    status: "booked",
    kind: bucket === "income" ? "income" : "expense",
    bucket_id: bucket && bucket !== "income" ? B[bucket] : null,
    categorized_by: bucket ? "rule" : "none",
    note: null,
    created_at: `${date}T12:00:00.000Z`,
    ...extra,
  });

  const sinceStart = Math.max(0, Math.round((parseISODate(today) - parseISODate(current.start)) / 86400000));
  const inPeriod = (n) => daysAgo(Math.min(n, sinceStart));

  const transactions = [
    tx(previousStart, 3480000, "LÖN ARBETSGIVAREN AB", "income"),
    tx(previousStart, 3125000, "LÖN KOMMUNEN", "income"),
    tx(current.start, 3480000, "LÖN ARBETSGIVAREN AB", "income"),
    tx(current.start, 3125000, "LÖN KOMMUNEN", "income"),
    // Förra perioden
    tx(daysAgo(sinceStart + 25), -1450000, "AUTOGIRO BRF ESKILSTUNAN", "Räkningar"),
    tx(daysAgo(sinceStart + 22), -64900, "ICA MAXI LINDHAGEN", "Livsmedel"),
    tx(daysAgo(sinceStart + 18), -189000, "RESTAURANG TRANAN", "Lyx"),
    tx(daysAgo(sinceStart + 12), -52300, "WILLYS ODENPLAN", "Livsmedel"),
    tx(daysAgo(sinceStart + 6), -97000, "SL ACCESS", "Transport"),
    tx(daysAgo(sinceStart + 28), -200000, "LYSA AB", "Lysa"),
    // Den här perioden
    tx(inPeriod(0), -1450000, "AUTOGIRO BRF ESKILSTUNAN", "Räkningar"),
    tx(inPeriod(0), -45900, "VATTENFALL AB", "Räkningar"),
    tx(inPeriod(1), -18900, "SPOTIFY", "Räkningar"),
    tx(inPeriod(0), -200000, "LYSA AB", "Lysa"),
    tx(inPeriod(0), -300000, "LYSA AB EXTRA", "Lysa"),
    tx(inPeriod(1), -97000, "SL ACCESS", "Transport"),
    tx(inPeriod(2), -71245, "ICA MAXI LINDHAGEN", "Livsmedel"),
    tx(inPeriod(2), -34900, "SYSTEMBOLAGET 0123", "Lyx"),
    tx(inPeriod(1), -24900, "KRONANS APOTEK", "Skönhet"),
    tx(inPeriod(1), -38800, "WILLYS ODENPLAN", "Livsmedel"),
    tx(inPeriod(0), -12500, "ESPRESSO HOUSE", "Jacks pengar", { categorized_by: "user" }),
    tx(inPeriod(0), -42900, "LINDEX GALLERIAN", null),
    tx(inPeriod(0), -15900, "K*ADLIBRIS", null),
    tx(inPeriod(0), -27450, "COOP KONSUM", "Livsmedel", { status: "pending" }),
  ];

  // Abonnemang: några månaders historik (det före startdatumet räknas inte i budgeten).
  const s1 = Math.min(1, sinceStart);
  const recurring = [
    ["NETFLIX.COM", [[64, -12900], [34, -12900], [4, -14900]]],
    ["SPOTIFY", [[s1 + 61, -18900], [s1 + 30, -18900]]],
    ["SATS SVERIGE AB", [[73, -54900], [42, -54900], [12, -54900]]],
    ["AUTOGIRO TELIA SVERIGE", [[81, -39900], [50, -39900], [20, -39900]]],
    ["VIAPLAY GROUP", [[110, -44900], [80, -44900], [50, -44900]]],
  ];
  for (const [description, charges] of recurring) {
    for (const [ago, amount] of charges) transactions.push(tx(daysAgo(ago), amount, description, "Räkningar"));
  }
  const subscriptions = [
    { id: id("s"), pattern: "spotify", name: "Spotify", status: "confirmed", interval: "monthly", amount: null, next_date: null },
    { id: id("s"), pattern: "viaplay group", name: "Viaplay", status: "confirmed", interval: "monthly", amount: null, next_date: null },
    { id: id("s"), pattern: "folksam", name: "Hemförsäkring Folksam", status: "confirmed", interval: "yearly", amount: 218400, next_date: daysAgo(-45) },
  ];

  const rules = defaultRulesFor(buckets).map((r) => ({ id: id("r"), ...r }));
  rules.push({ id: id("r"), pattern: "brf eskilstunan", kind: "expense", bucket_id: B["Räkningar"] });

  const quests = members.flatMap((m, i) => [
    { id: id("q"), owner_id: m.user_id, title: "Läst Bibeln", icon: "📖", description: null, bible: true, kind: "streak", reward_amount: 12500, every_days: 7, sort_order: 0, archived: false },
    { id: id("q"), owner_id: m.user_id, title: "10 000 steg", icon: "👟", description: "Snitt på minst 10 000 steg de senaste 7 dagarna i Hälsa.", kind: "cooldown", reward_amount: 10000, every_days: 7, sort_order: 1, archived: false },
  ]);
  const checkDays = (quest, ...ago) => ago.map((n) => ({ quest_id: quest.id, day: daysAgo(n), created_at: `${daysAgo(n)}T20:00:00.000Z` }));
  const quest_checks = [...checkDays(quests[0], 1, 2, 3, 4, 5), ...checkDays(quests[2], 0, 1, 2)];
  // Jack har läst 1 Mosebok och början av 2 Mosebok, ett kapitel om dagen den senaste tiden.
  const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
  const bible_reads = [
    ...range(1, 50).map((c) => ({ owner_id: "u-jack", book: 1, chapter: c, read_on: null, created_at: `${daysAgo(30)}T20:00:00.000Z` })),
    ...range(1, 19).map((c) => ({ owner_id: "u-jack", book: 2, chapter: c, read_on: null, created_at: `${daysAgo(30)}T20:00:00.000Z` })),
    ...range(20, 24).map((c, i) => ({ owner_id: "u-jack", book: 2, chapter: c, read_on: daysAgo(5 - i), created_at: `${daysAgo(5 - i)}T20:00:00.000Z` })),
    ...range(1, 4).map((c) => ({ owner_id: "u-jack", book: 40, chapter: c, read_on: null, created_at: `${daysAgo(60)}T20:00:00.000Z` })),
  ];
  const quest_claims = [{ id: id("c"), quest_id: quests[3].id, owner_id: "u-partner", day: daysAgo(3), run_start: null, milestone: null, amount: 10000, transfer_id: null, created_at: `${daysAgo(3)}T19:00:00.000Z` }];

  return {
    members,
    settings: { id: 1, period_start_day: startDay, start_date: previousStart, start_balance: 1250000, quest_bucket_id: B["Quests"] },
    buckets,
    allocations,
    transfers: [{ id: id("f"), from_bucket: B["Lyx"], to_bucket: B["Livsmedel"], amount: 50000, note: "Middagsbjudning", created_by: "u-jack", created_at: `${previousStart}T18:00:00.000Z` }],
    transactions,
    rules,
    bank_connections: [],
    quick_tokens: [],
    push_subscriptions: [],
    quests,
    quest_checks,
    quest_claims,
    bible_reads,
    subscriptions,
  };
}
