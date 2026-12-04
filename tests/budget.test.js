import {
  periodFor,
  periodStartOf,
  autoAllocate,
  mergeAllocations,
  computeBudget,
  weekFor,
  activeTransactions,
  parseAmountToOre,
  formatKr,
  visibleTo,
} from "../supabase/functions/_shared/budget.js";
import { classify, matchRule, suggestPattern, findMatchForBooked, defaultRulesFor } from "../supabase/functions/_shared/categorize.js";
import { runsOf, streakStatus, cooldownStatus, planClaim, dayLocked } from "../js/quests.js";
import { BOOKS, TOTAL_CHAPTERS, TESTAMENTS, bibleProgress, chapterList, nextChapter } from "../js/bible.js";

export const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const eq = (actual, expected, msg = "") => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${msg} väntade ${e}, fick ${a}`);
};

// --- Lönemånad ---------------------------------------------------------

test("den 25:e på en vardag är periodstart", () => {
  eq(periodStartOf(2026, 8, 25), "2026-09-25"); // fredag
});

test("den 25:e på en lördag flyttas till fredag", () => {
  eq(periodStartOf(2026, 9, 25), "2026-10-23"); // 25 okt 2026 är söndag → fre 23
  eq(periodStartOf(2026, 6, 25), "2026-07-24"); // 25 jul 2026 är lördag → fre 24
});

test("datum före periodstart hör till föregående period", () => {
  eq(periodFor("2026-10-22", 25), { key: "2026-09", start: "2026-09-25", end: "2026-10-22" });
  eq(periodFor("2026-10-23", 25), { key: "2026-10", start: "2026-10-23", end: "2026-11-24" });
});

test("perioden över årsskiftet", () => {
  eq(periodFor("2027-01-10", 25), { key: "2026-12", start: "2026-12-25", end: "2027-01-24" });
});

test("startdag 1 som hamnar på helg flyttas in i föregående månad", () => {
  // 1 nov 2026 är söndag → perioden börjar fre 30 okt
  eq(periodFor("2026-10-30", 1).key, "2026-11");
  eq(periodFor("2026-10-29", 1).key, "2026-10");
});

// --- Automatisk fördelning ----------------------------------------------

/** Lönemånaden 25 nov–24 dec 2026, startsaldo 0 och en lön som kommer in. */
function allocState({ buckets, income = 0, allocations = [], transactions = [], today = "2026-11-25", start_date = "2026-10-27" }) {
  return {
    settings: { start_date, start_balance: 0, period_start_day: 25, auto_allocate: true },
    buckets: buckets.map((b, i) => ({ kind: "spending", monthly_amount: 0, cap_amount: null, overflow_rank: null, sort_order: i, name: b.id, ...b })),
    allocations,
    transfers: [],
    transactions: income ? [{ date: "2026-11-25", amount: income, kind: "income" }, ...transactions] : transactions,
    today,
  };
}
const added = (r) => Object.fromEntries(r.added.map((a) => [`${a.bucket_id}|${a.source}`, a.amount]));

test("lönen fyller månadsbeloppen i ordning", () => {
  const r = autoAllocate(allocState({ income: 1000000, buckets: [{ id: "mat", monthly_amount: 700000 }, { id: "lyx", monthly_amount: 500000 }] }));
  eq(added(r), { "mat|base": 700000, "lyx|base": 300000 });
  eq(r.rows, [
    { bucket_id: "mat", period_start: "2026-11-25", source: "base", amount: 700000 },
    { bucket_id: "lyx", period_start: "2026-11-25", source: "base", amount: 300000 },
  ]);
});

test("privata hinkar fylls efter de gemensamma", () => {
  const r = autoAllocate(
    allocState({ income: 500000, buckets: [{ id: "egna", kind: "personal", monthly_amount: 500000 }, { id: "mat", monthly_amount: 400000 }] }),
  );
  eq(added(r), { "mat|base": 400000, "egna|base": 100000 });
});

test("taket stoppar påfyllningen och resten blir överskott", () => {
  const s = allocState({
    income: 1600000,
    buckets: [{ id: "mat", monthly_amount: 700000, cap_amount: 1000000 }, { id: "buffert", kind: "savings", cap_amount: 10000000, overflow_rank: 1 }],
    // 6 000 kr kvar i Livsmedel sedan förra månaden
    allocations: [{ bucket_id: "mat", period_start: "2026-10-23", source: "base", amount: 600000 }],
    start_date: "2026-10-01",
  });
  eq(added(autoAllocate(s)), { "mat|base": 400000, "buffert|overflow": 600000 });
});

test("överskottet fyller ordning 1 till taket, sedan delar ordning 2 lika", () => {
  const r = autoAllocate(
    allocState({
      income: 1000000,
      buckets: [
        { id: "buffert", kind: "savings", cap_amount: 400000, overflow_rank: 1 },
        { id: "resa", kind: "savings", cap_amount: 100000, overflow_rank: 2 },
        { id: "jack", kind: "personal", overflow_rank: 2 },
        { id: "julia", kind: "personal", overflow_rank: 2 },
      ],
    }),
  );
  // 6 000 kvar efter bufferten: 2 000 var, men Resa når taket vid 1 000 och resten delas av de andra.
  eq(added(r), { "buffert|overflow": 400000, "resa|overflow": 100000, "jack|overflow": 250000, "julia|overflow": 250000 });
});

test("lika delning i hela kronor, öresresten till den första", () => {
  const r = autoAllocate(allocState({ income: 100050, buckets: [{ id: "a", overflow_rank: 1 }, { id: "b", overflow_rank: 1 }, { id: "c", overflow_rank: 1 }] }));
  eq(added(r), { "a|overflow": 33450, "b|overflow": 33300, "c|overflow": 33300 });
});

test("andra lönen samma månad fyller bara det som fattas", () => {
  const s = allocState({
    income: 1600000,
    buckets: [{ id: "mat", monthly_amount: 700000 }, { id: "lyx", monthly_amount: 500000 }, { id: "buffert", overflow_rank: 1 }],
    allocations: [
      { bucket_id: "mat", period_start: "2026-11-25", source: "base", amount: 700000 },
      { bucket_id: "lyx", period_start: "2026-11-25", source: "base", amount: 100000 },
    ],
    today: "2026-12-01",
  });
  const r = autoAllocate(s);
  eq(added(r), { "lyx|base": 400000, "buffert|overflow": 400000 });
  eq(r.rows.find((x) => x.bucket_id === "lyx").amount, 500000, "nytt totalbelopp");
});

test("samma tillstånd fördelas bara en gång", () => {
  const s = allocState({ income: 1000000, buckets: [{ id: "mat", monthly_amount: 700000 }, { id: "buffert", overflow_rank: 1 }] });
  mergeAllocations(s.allocations, autoAllocate(s).rows);
  eq(computeBudget(s).attFordela, 0);
  eq(autoAllocate(s).rows, []);
});

test("perioden före startdatumet fördelas inte", () => {
  const s = allocState({ buckets: [{ id: "mat", monthly_amount: 700000 }], today: "2026-11-14", start_date: "2026-10-27" });
  s.transactions = [{ date: "2026-11-14", amount: 3000000, kind: "income" }];
  const r = autoAllocate(s);
  eq(r.rows, []);
  eq(r.waitUntil, "2026-11-25");
});

test("lön som kommer sista veckan väntar till nästa lönemånad", () => {
  // Lönen före jul kommer den 23 december, perioden slutar den 24.
  const s = allocState({ buckets: [{ id: "buffert", overflow_rank: 1 }], today: "2026-12-23" });
  s.transactions = [{ date: "2026-12-23", amount: 6000000, kind: "income" }];
  const r = autoAllocate(s);
  eq(r.rows, []);
  eq(r.waitUntil, "2026-12-25");
  eq(autoAllocate({ ...s, today: "2026-12-25" }).added.length, 1);
});

test("inget fördelas när automatiken är avslagen", () => {
  const s = allocState({ income: 1000000, buckets: [{ id: "mat", monthly_amount: 700000 }] });
  s.settings.auto_allocate = false;
  eq(autoAllocate(s), { rows: [], added: [], waitUntil: null });
});

test("inget fördelas när Att fördela är tomt eller negativt", () => {
  const s = allocState({ buckets: [{ id: "mat", monthly_amount: 700000 }] });
  s.transactions = [{ date: "2026-11-26", amount: -50000, kind: "income" }];
  eq(autoAllocate(s).rows, []);
});

// --- Saldon -----------------------------------------------------------

function state(overrides = {}) {
  return {
    settings: { start_date: "2026-10-01", start_balance: 2000000, period_start_day: 25 },
    buckets: [
      { id: "mat", name: "Livsmedel" },
      { id: "lyx", name: "Lyx" },
    ],
    allocations: [],
    transfers: [],
    transactions: [],
    today: "2026-11-30",
    ...overrides,
  };
}

test("överskott rullar över till nästa månad", () => {
  const s = state({
    allocations: [
      { bucket_id: "mat", period_start: "2026-10-23", amount: 500000 },
      { bucket_id: "mat", period_start: "2026-11-25", amount: 500000 },
    ],
    transactions: [{ date: "2026-11-01", amount: -400000, kind: "expense", bucket_id: "mat" }],
  });
  const b = computeBudget(s).buckets.get("mat");
  eq(b.balance, 600000, "saldo");
  eq(b.spentPeriod, 0, "spenderat denna period");
  eq(b.ratio, 1, "stapel");
});

test("överdrag dras av nästa månad", () => {
  const s = state({
    allocations: [
      { bucket_id: "lyx", period_start: "2026-10-23", amount: 100000 },
      { bucket_id: "lyx", period_start: "2026-11-25", amount: 100000 },
    ],
    transactions: [
      { date: "2026-11-10", amount: -130000, kind: "expense", bucket_id: "lyx" },
      { date: "2026-11-26", amount: -20000, kind: "expense", bucket_id: "lyx" },
    ],
  });
  const b = computeBudget(s).buckets.get("lyx");
  eq(b.balance, 50000, "saldo");
  eq(b.spentPeriod, -20000);
  eq(b.periodTotal, 70000, "tillgängligt i perioden = 1000 − 300 i överdrag");
});

test("veckan beskärs till lönemånaden", () => {
  const p = periodFor("2026-10-29", 25); // 23 okt – 24 nov
  eq(weekFor("2026-10-29", p), { start: "2026-10-26", end: "2026-11-01", days: 7, daysLeft: 30 });
  eq(weekFor("2026-10-23", p), { start: "2026-10-23", end: "2026-10-25", days: 3, daysLeft: 33 });
  eq(weekFor("2026-11-24", p), { start: "2026-11-23", end: "2026-11-24", days: 2, daysLeft: 2 });
});

test("veckans belopp är saldot vid veckans start delat på återstående dagar", () => {
  // Mån 30 nov, perioden slutar 24 dec: 25 dagar kvar, varav 7 i veckan.
  const s = state({
    allocations: [{ bucket_id: "mat", period_start: "2026-11-25", amount: 500000 }],
    transactions: [
      { date: "2026-11-26", amount: -100000, kind: "expense", bucket_id: "mat" },
      { date: "2026-11-30", amount: -20000, kind: "expense", bucket_id: "mat" },
    ],
  });
  const b = computeBudget(s).buckets.get("mat");
  eq(b.spentWeek, -20000);
  eq(b.weekLeft, 112000 - 20000, "4000 kr × 7/25 = 1120 kr, minus 200 kr");
});

test("sista veckan får man spendera hela saldot", () => {
  const s = state({
    today: "2026-12-23",
    allocations: [{ bucket_id: "mat", period_start: "2026-11-25", amount: 500000 }],
    transactions: [{ date: "2026-12-22", amount: -30000, kind: "expense", bucket_id: "mat" }],
  });
  const b = computeBudget(s).buckets.get("mat");
  eq(b.weekLeft, b.balance);
});

test("köper man för mycket blir veckans belopp negativt", () => {
  const s = state({
    allocations: [{ bucket_id: "mat", period_start: "2026-11-25", amount: 500000 }],
    transactions: [{ date: "2026-11-30", amount: -200000, kind: "expense", bucket_id: "mat" }],
  });
  eq(computeBudget(s).buckets.get("mat").weekLeft, 140000 - 200000);
});

test("återbetalning ökar hinkens saldo", () => {
  const s = state({
    allocations: [{ bucket_id: "mat", period_start: "2026-11-25", amount: 100000 }],
    transactions: [
      { date: "2026-11-26", amount: -50000, kind: "expense", bucket_id: "mat" },
      { date: "2026-11-27", amount: 5000, kind: "expense", bucket_id: "mat" },
    ],
  });
  eq(computeBudget(s).buckets.get("mat").balance, 55000);
});

test("flytt mellan hinkar och från Att fördela", () => {
  const s = state({
    allocations: [{ bucket_id: "lyx", period_start: "2026-11-25", amount: 100000 }],
    transfers: [
      { from_bucket: "lyx", to_bucket: "mat", amount: 30000, created_at: "2026-11-26T10:00:00Z" },
      { from_bucket: null, to_bucket: "mat", amount: 10000, created_at: "2026-11-26T10:00:00Z" },
    ],
  });
  const r = computeBudget(s);
  eq(r.buckets.get("lyx").balance, 70000);
  eq(r.buckets.get("mat").balance, 40000);
  eq(r.attFordela, 2000000 - 100000 - 10000);
});

test("Att fördela: startsaldo + inkomster − påfyllningar", () => {
  const s = state({
    allocations: [
      { bucket_id: "mat", period_start: "2026-11-25", amount: 600000 },
      { bucket_id: "mat", period_start: "2026-12-25", amount: 600000 }, // framtida räknas inte
    ],
    transactions: [{ date: "2026-11-25", amount: 3500000, kind: "income", bucket_id: null }],
  });
  eq(computeBudget(s).attFordela, 2000000 + 3500000 - 600000);
});

test("kontrollsumman blir startsaldo + alla transaktioner", () => {
  const txs = [
    { date: "2026-11-25", amount: 3500000, kind: "income" },
    { date: "2026-11-26", amount: -45000, kind: "expense", bucket_id: "mat" },
    { date: "2026-11-27", amount: -12000, kind: "expense", bucket_id: null },
    { date: "2026-11-28", amount: -500000, kind: "income" }, // överföring till sparkonto
    { date: "2026-09-01", amount: -99999, kind: "expense", bucket_id: "mat" }, // före start, räknas inte
  ];
  const s = state({
    allocations: [{ bucket_id: "mat", period_start: "2026-11-25", amount: 600000 }],
    transfers: [{ from_bucket: "mat", to_bucket: "lyx", amount: 1000, created_at: "2026-11-26" }],
    transactions: txs,
  });
  const r = computeBudget(s);
  eq(r.total, 2000000 + 3500000 - 45000 - 12000 - 500000);
  eq(r.uncategorized, -12000);
  eq(r.uncategorizedCount, 1);
});

test("privata hinkar syns bara för ägaren", () => {
  const egna = { kind: "personal", owner_id: "jack" };
  eq(visibleTo(egna, "jack"), true);
  eq(visibleTo(egna, "julia"), false);
  eq(visibleTo({ kind: "personal", owner_id: null }, "julia"), true, "utan ägare");
  eq(visibleTo({ kind: "spending", owner_id: null }, "julia"), true, "gemensam");
  eq(visibleTo({ kind: "debt", owner_id: "jack" }, "julia"), false, "skuld");
});

test("skulden är lånen minus återbetalningarna, och pengarna flyttas som vanligt", () => {
  const s = state({
    buckets: [
      { id: "mat", name: "Livsmedel" },
      { id: "jack", name: "Jacks pengar", kind: "personal", owner_id: "u1" },
      { id: "skuld", name: "Skuld", kind: "debt", owner_id: "u1" },
    ],
    allocations: [{ bucket_id: "mat", period_start: "2026-11-25", amount: 500000 }],
    transfers: [
      { from_bucket: null, to_bucket: "jack", amount: 300000, debt_bucket: "skuld", debt_kind: "loan", created_at: "2026-11-26T10:00:00Z" },
      { from_bucket: "mat", to_bucket: "jack", amount: 50000, debt_bucket: "skuld", debt_kind: "loan", created_at: "2026-11-27T10:00:00Z" },
      { from_bucket: "jack", to_bucket: null, amount: 100000, debt_bucket: "skuld", debt_kind: "repay", created_at: "2026-11-28T10:00:00Z" },
      { from_bucket: "mat", to_bucket: "jack", amount: 20000, created_at: "2026-11-28T11:00:00Z" },
    ],
  });
  const r = computeBudget(s);
  const d = r.buckets.get("skuld");
  eq([d.borrowed, d.repaid, d.debt, d.balance], [350000, 100000, 250000, 0], "skuld");
  eq(r.buckets.get("jack").balance, 270000, "egna hinken");
  eq(r.buckets.get("mat").balance, 430000, "gemensamma hinken");
  eq(r.attFordela, 2000000 - 500000 - 300000 + 100000, "Att fördela");
  eq(r.total, 2000000, "totalen ändras inte");
});

test("ett köp i skuldhinken betalas med Att fördela och blir ett lån", () => {
  const s = state({
    buckets: [
      { id: "jack", name: "Jacks pengar", kind: "personal", owner_id: "u1" },
      { id: "skuld", name: "Skuld", kind: "debt", owner_id: "u1" },
    ],
    transfers: [{ from_bucket: "jack", to_bucket: null, amount: 10000, debt_bucket: "skuld", debt_kind: "repay", created_at: "2026-11-28T10:00:00Z" }],
    transactions: [
      { date: "2026-11-26", kind: "expense", bucket_id: "skuld", amount: -60000 },
      { date: "2026-11-27", kind: "expense", bucket_id: "skuld", amount: 5000 },
    ],
  });
  const r = computeBudget(s);
  const d = r.buckets.get("skuld");
  eq([d.borrowed, d.repaid, d.debt, d.balance], [55000, 10000, 45000, 0], "skuld");
  eq(r.attFordela, 2000000 - 60000 + 5000 + 10000, "Att fördela");
  eq(r.uncategorizedCount, 0, "inte osorterat");
  eq(r.total, 2000000 - 55000, "totalen följer kontot");
});

test("skuldhinkar fylls aldrig på automatiskt", () => {
  const s = allocState({ buckets: [{ id: "skuld", kind: "debt", monthly_amount: 100000 }, { id: "mat", monthly_amount: 700000 }] });
  eq(autoAllocate(s).added.map((a) => a.bucket_id).includes("skuld"), false);
});

// --- Belopp ------------------------------------------------------------

test("belopp tolkas till öre", () => {
  eq(parseAmountToOre("342,50 kr"), 34250);
  eq(parseAmountToOre("SEK 1,234.50"), 123450);
  eq(parseAmountToOre("1 234,50 kr"), 123450);
  eq(parseAmountToOre("12.5"), 1250);
  eq(parseAmountToOre("-99"), -9900);
  eq(parseAmountToOre(42), 4200);
  eq(Number.isNaN(parseAmountToOre("abc")), true);
});

test("belopp formateras på svenska", () => {
  eq(formatKr(215800).replace(/\s/g, " "), "2 158 kr");
  eq(formatKr(-34250).replace(/\s/g, " "), "−342,50 kr");
});

// --- Regler -------------------------------------------------------------

const rules = [
  { pattern: "ica", kind: "expense", bucket_id: "mat" },
  { pattern: "ica maxi", kind: "expense", bucket_id: "maxi" },
  { pattern: "sl", kind: "expense", bucket_id: "transport" },
  { pattern: "lön", kind: "income", bucket_id: null },
];

test("längsta matchande regeln vinner", () => {
  eq(matchRule({ description: "ICA MAXI LINDHAGEN" }, rules).bucket_id, "maxi");
  eq(matchRule({ description: "ICA NARA" }, rules).bucket_id, "mat");
});

test("korta mönster kräver helt ord", () => {
  eq(matchRule({ description: "SL ACCESS" }, rules)?.bucket_id, "transport");
  eq(matchRule({ description: "SLAKTERIET" }, rules), null);
  eq(matchRule({ description: "MUSICA" }, rules), null);
});

test("klassificering av inkomst och okänt", () => {
  eq(classify({ description: "LÖN OKT", amount: 3000000 }, rules), { kind: "income", bucket_id: null, categorized_by: "rule" });
  eq(classify({ description: "SWISH FRÅN ANNA", amount: 20000 }, rules).kind, "income");
  eq(classify({ description: "OKÄND BUTIK", amount: -1000 }, rules), { kind: "expense", bucket_id: null, categorized_by: "none" });
});

test("mönsterförslag från bankbeskrivning", () => {
  eq(suggestPattern("K*ICA MAXI LINDHAGEN 25/10"), "ica maxi");
  eq(suggestPattern("SYSTEMBOLAGET 0123"), "systembolaget");
});

test("standardregler skapas för hinkar som finns", () => {
  const r = defaultRulesFor([{ id: "m", name: "Livsmedel" }]);
  eq(r.some((x) => x.pattern === "willys" && x.bucket_id === "m"), true);
  eq(r.some((x) => x.pattern === "lön" && x.kind === "income"), true);
  eq(r.some((x) => x.pattern === "systembolaget"), false);
});

test("bokförd transaktion matchas mot reserverad", () => {
  const cands = [
    { id: "a", status: "pending", amount: -34250, date: "2026-11-01" },
    { id: "b", status: "pending", amount: -34250, date: "2026-11-03" },
    { id: "c", status: "booked", amount: -34250, date: "2026-11-03" },
    { id: "d", status: "quick", amount: -999, date: "2026-11-03" },
  ];
  eq(findMatchForBooked({ amount: -34250, date: "2026-11-04" }, cands).id, "b");
  eq(findMatchForBooked({ amount: -999, date: "2026-11-09" }, cands)?.id, undefined);
  eq(findMatchForBooked({ amount: -999, date: "2026-11-08" }, cands).id, "d");
});

test("rader från avstängda bankkonton räknas inte", () => {
  const conns = [
    { id: "på", enabled: true },
    { id: "av", enabled: false },
  ];
  const txs = [
    { id: "a", connection_id: "på" },
    { id: "b", connection_id: "av" },
    { id: "c", connection_id: null },
  ];
  eq(activeTransactions(txs, conns).map((t) => t.id).join(","), "a,c");
  eq(activeTransactions(txs, []).length, 3);
});

// --- Quests --------------------------------------------------------------

const bible = { id: "q1", kind: "streak", every_days: 7, reward_amount: 12500 };
const steps = { id: "q2", kind: "cooldown", every_days: 7, reward_amount: 10000 };
const checksFor = (...days) => days.map((day) => ({ quest_id: "q1", day }));
const range = (from, n) => Array.from({ length: n }, (_, i) => {
  const d = new Date(from + "T12:00:00");
  d.setDate(d.getDate() + i);
  return d.toLocaleDateString("sv-SE");
});

test("dagar i följd blir svitar, även över månadsskiftet", () => {
  eq(runsOf(["2026-11-02", "2026-10-31", "2026-11-01", "2026-11-04"]).map((r) => [r.start, r.length]), [
    ["2026-10-31", 3],
    ["2026-11-04", 1],
  ]);
});

test("sviten lever om igår är ibockat men inte idag", () => {
  const s = streakStatus(bible, checksFor(...range("2026-11-10", 4)), [], "2026-11-14");
  eq([s.length, s.target, s.inBlock, s.checkedToday, s.checkedYesterday], [4, 7, 4, false, true]);
});

test("en missad dag nollställer sviten", () => {
  const s = streakStatus(bible, checksFor(...range("2026-11-08", 5)), [], "2026-11-14");
  eq([s.length, s.target, s.claimable.length], [0, 7, 0]);
});

test("sjunde dagen ger en belöning, sedan räknas mot 14", () => {
  const checks = checksFor(...range("2026-11-08", 7));
  const before = streakStatus(bible, checks, [], "2026-11-14");
  eq([before.length, before.target, before.inBlock, before.amount], [7, 7, 7, 12500]);
  const claims = [{ quest_id: "q1", run_start: "2026-11-08", milestone: 7, day: "2026-11-14" }];
  const after = streakStatus(bible, checks, claims, "2026-11-14");
  eq([after.length, after.target, after.inBlock, after.amount], [7, 14, 0, 0]);
});

test("intjänad belöning finns kvar fast sviten bryts", () => {
  const s = streakStatus(bible, checksFor(...range("2026-11-01", 9)), [], "2026-11-14");
  eq([s.length, s.claimable, s.amount], [0, [{ run_start: "2026-11-01", milestone: 7 }], 12500]);
});

test("två ej tagna belöningar i samma svit tas tillsammans", () => {
  const plan = planClaim(bible, checksFor(...range("2026-11-01", 14)), [], "2026-11-14");
  eq(plan.amount, 25000);
  eq(plan.rows.map((r) => r.milestone), [7, 14]);
});

test("dagar som ingår i en tagen belöning går inte att bocka ur", () => {
  const claims = [{ quest_id: "q1", run_start: "2026-11-08", milestone: 7 }];
  eq(dayLocked(bible, claims, "2026-11-14"), true);
  eq(dayLocked(bible, claims, "2026-11-15"), false);
});

test("stegen kan tas igen sju dagar efter förra gången", () => {
  eq(cooldownStatus(steps, [], "2026-11-14").ready, true);
  const claims = [{ quest_id: "q2", day: "2026-11-14" }];
  const s = cooldownStatus(steps, claims, "2026-11-16");
  eq([s.ready, s.daysLeft, s.nextDay], [false, 5, "2026-11-21"]);
  eq(cooldownStatus(steps, claims, "2026-11-21").ready, true);
  let error = "";
  try {
    planClaim(steps, [], claims, "2026-11-20");
  } catch (e) {
    error = e.message;
  }
  eq(error, "Nya pengar kan tas om 1 dag");
});

// --- Bibeln --------------------------------------------------------------

const read = (book, chapter, created_at = "2026-11-01T20:00:00Z") => ({ book, chapter, created_at });

test("Bibeln har 66 böcker och 1 189 kapitel", () => {
  eq(BOOKS.length, 66);
  eq(TOTAL_CHAPTERS, 1189);
  eq(TESTAMENTS.map((t) => t.total), [929, 260]);
});

test("framsteg räknar varje kapitel en gång", () => {
  const p = bibleProgress([read(1, 1), read(1, 2), read(1, 2), read(40, 1)]);
  eq([p.read, p.testaments.map((t) => t.read), p.book(1).size], [3, [2, 1], 2]);
});

test("nästa kapitel är det efter det senast ibockade", () => {
  eq(nextChapter([]), { book: 1, chapter: 1 });
  eq(nextChapter([read(1, 1), read(2, 24, "2026-11-10T20:00:00Z"), read(1, 2)]), { book: 2, chapter: 25 });
});

test("nästa kapitel hoppar över lästa och går vidare till nästa bok", () => {
  eq(nextChapter([read(1, 50, "2026-11-10T20:00:00Z"), read(2, 1)]), { book: 2, chapter: 2 });
});

test("efter Uppenbarelseboken börjar det om på det första olästa", () => {
  eq(nextChapter([read(1, 1), read(66, 22, "2026-11-10T20:00:00Z")]), { book: 1, chapter: 2 });
});

test("kapitel i följd skrivs ihop", () => {
  eq(chapterList([read(2, 25), read(2, 24), read(1, 3), read(2, 26), read(57, 1)]), "1 Mos 3, 2 Mos 24–26, Filem");
  eq(chapterList([read(2, 26), read(2, 27), read(2, 31), read(2, 32)]), "2 Mos 26–27, 31–32");
});
