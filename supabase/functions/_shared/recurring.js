// Abonnemang och andra återkommande betalningar. Hittas i transaktionerna och
// kombineras med det hushållet har bekräftat, dolt eller lagt till för hand
// (tabellen subscriptions). Ren logik utan databas, så att den går att testa.
import { parseISODate, toISODate } from "./budget.js";
import { matchRule } from "./categorize.js";

/**
 * Intervallen som känns igen.
 * gap: tillåtna dagar mellan två dragningar. late: dagar efter väntad dragning
 * innan den räknas som utebliven. perMonth: faktor till kostnad per månad.
 */
export const INTERVALS = {
  weekly: { label: "varje vecka", gap: [5, 9], late: 5, perMonth: 52 / 12, minCount: 4 },
  monthly: { label: "varje månad", gap: [24, 38], late: 12, perMonth: 1, minCount: 2 },
  quarterly: { label: "var tredje månad", gap: [80, 100], late: 25, perMonth: 1 / 3, minCount: 2 },
  yearly: { label: "varje år", gap: [345, 385], late: 35, perMonth: 1 / 12, minCount: 2 },
};

/** Ord före själva säljaren som inte säger något om vem som tar betalt. */
const PREFIXES = new Set(["autogiro", "ag", "bg", "pg", "kortköp", "kortkop", "köp", "kop", "betalning", "e-faktura", "efaktura", "paypal", "klarna", "k", "bankgiro", "plusgiro"]);

/**
 * Normaliserat säljarnamn att gruppera dragningar på.
 * "PAYPAL *SPOTIFY P1A2B3" → "spotify", "AUTOGIRO BRF ESKILSTUNAN" → "brf eskilstunan",
 * "K*NETFLIX.COM 12/11" → "netflix.com".
 */
export function merchantKey(tx) {
  const words = `${tx.description || ""}`
    .toLowerCase()
    .replace(/[*#/\\_,:;()]/g, " ")
    .split(/\s+/)
    .filter((w) => w && /[a-zåäöéü]/.test(w) && !/\d{2,}/.test(w) && !/^[a-z]\d/.test(w));
  while (words.length > 1 && PREFIXES.has(words[0])) words.shift();
  return words.slice(0, 2).join(" ");
}

/** "brf eskilstunan" → "Brf Eskilstunan", "netflix.com" → "Netflix.com". */
export function merchantName(key) {
  return key.replace(/(^|\s)(\S)/g, (_, space, c) => space + c.toUpperCase());
}

const dayMs = 86400000;
const daysBetween = (a, b) => Math.round((parseISODate(b) - parseISODate(a)) / dayMs);
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Nästa dragning efter `date`: samma dag i månaden för månads-, kvartals- och årsintervall. */
export function nextDate(date, interval) {
  const d = parseISODate(date);
  if (interval === "weekly") {
    d.setDate(d.getDate() + 7);
    return toISODate(d);
  }
  const months = interval === "monthly" ? 1 : interval === "quarterly" ? 3 : 12;
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last));
  return toISODate(d);
}

/** Flyttar fram en planerad dragning tills den inte ligger före `today`. */
export function rollForward(date, interval, today) {
  let d = date;
  for (let i = 0; i < 1000 && d < today; i++) d = nextDate(d, interval);
  return d;
}

/**
 * Avgör om dragningarna (äldst först) ser ut som en återkommande betalning.
 * Alla mellanrum ska passa samma intervall och beloppen ska vara ungefär lika.
 * Två månadsdragningar räcker om beloppen är nästan exakt lika; annars krävs tre.
 */
export function analyzeCharges(charges) {
  if (charges.length < 2) return null;
  const gaps = [];
  for (let i = 1; i < charges.length; i++) gaps.push(daysBetween(charges[i - 1].date, charges[i].date));
  const mid = median(gaps);
  const interval = Object.keys(INTERVALS).find((k) => mid >= INTERVALS[k].gap[0] && mid <= INTERVALS[k].gap[1]);
  if (!interval) return null;
  const spec = INTERVALS[interval];
  if (charges.length < spec.minCount) return null;
  if (!gaps.every((g) => g >= spec.gap[0] && g <= spec.gap[1])) return null;

  const amounts = charges.map((c) => -c.amount);
  if (amounts.some((a) => a <= 0)) return null;
  const typical = median(amounts);
  // Prishöjningar ska inte göra att abonnemanget försvinner, men matinköp ska inte se ut som ett.
  const tolerance = charges.length === 2 ? 0.03 : 0.25;
  if (!amounts.every((a) => Math.abs(a - typical) <= typical * tolerance)) return null;
  return { interval, typical };
}

/** Delar dragningar från samma säljare i grupper med ungefär samma belopp, t.ex. två Spotify-konton. */
function amountClusters(charges) {
  const sorted = [...charges].sort((a, b) => a.amount - b.amount);
  const clusters = [];
  for (const c of sorted) {
    const cur = clusters[clusters.length - 1];
    if (cur && -c.amount <= -cur[cur.length - 1].amount * 1.2 && -c.amount >= -cur[cur.length - 1].amount / 1.2) cur.push(c);
    else clusters.push([c]);
  }
  return clusters.map((cl) => cl.sort((a, b) => a.date.localeCompare(b.date)));
}

/** Den hink som flest av dragningarna ligger i. */
function commonBucket(charges) {
  const count = new Map();
  for (const c of charges) if (c.bucket_id) count.set(c.bucket_id, (count.get(c.bucket_id) || 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** Bygger en post av dragningar som analyzeCharges har godkänt (eller null för en manuell utan historik). */
function describe({ charges, interval, amount, today }) {
  const spec = INTERVALS[interval];
  const last = charges[charges.length - 1] ?? null;
  const prev = charges[charges.length - 2] ?? null;
  const before = charges[charges.length - 3] ?? null;
  const next = last ? nextDate(last.date, interval) : null;
  // Nytt pris bara om det gamla var fast. Elräkningar och liknande varierar varje gång.
  const priceChange =
    before && Math.abs(last.amount - prev.amount) >= 100 && Math.abs(prev.amount - before.amount) < 100 ? { from: -prev.amount, to: -last.amount } : null;
  return {
    interval,
    amount,
    monthly: Math.round(amount * spec.perMonth),
    yearly: Math.round(amount * spec.perMonth * 12),
    lastDate: last?.date ?? null,
    nextDate: next,
    late: !!next && daysBetween(next, today) > spec.late,
    priceChange,
    bucket_id: commonBucket(charges),
    charges: [...charges].reverse(),
  };
}

const isCharge = (t) => t.amount < 0;

/**
 * Alla återkommande betalningar.
 *
 * transactions: de transaktioner användaren ser (alla typer, nya först eller i valfri ordning).
 * subscriptions: rader ur tabellen subscriptions.
 *
 * Returnerar en lista med poster:
 *   id        "s:<uuid>" för sparade, "k:<säljare>" för förslag
 *   status    "confirmed" (bekräftad eller tillagd för hand) eller "suggested"
 *   name, pattern, interval, amount (ören, positivt), monthly, yearly,
 *   lastDate, nextDate, late (väntad dragning har uteblivit), priceChange,
 *   bucket_id, charges (dragningarna, nyast först), subscription (raden, om sparad)
 * Dolda (status "ignored") och förslag som har slutat dras kommer inte med.
 */
export function findRecurring(transactions, subscriptions = [], today) {
  const charges = transactions.filter(isCharge).sort((a, b) => a.date.localeCompare(b.date));
  const saved = subscriptions.filter((s) => s.pattern);
  const byPattern = new Map(saved.map((s) => [s.pattern, s]));

  /** Sparad rad en dragning hör till: exakt samma säljarnyckel, annars längsta mönstret som finns i texten. */
  const savedFor = (t, key) => byPattern.get(key) ?? matchRule(t, saved);

  const groups = new Map(); // nyckel → dragningar
  const savedCharges = new Map(); // subscription.id → dragningar
  for (const t of charges) {
    const key = merchantKey(t);
    const sub = savedFor(t, key);
    if (sub) {
      if (!savedCharges.has(sub.id)) savedCharges.set(sub.id, []);
      savedCharges.get(sub.id).push(t);
      continue;
    }
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }

  const out = [];

  for (const sub of saved) {
    if (sub.status !== "confirmed") continue;
    const list = savedCharges.get(sub.id) ?? [];
    // Hittade dragningar går före det som skrevs in för hand, utom när de inte bildar ett mönster.
    let found = analyzeCharges(list);
    if (!found && list.length >= 4) {
      const best = amountClusters(list)
        .map((cl) => ({ cl, a: analyzeCharges(cl) }))
        .filter((x) => x.a)
        .sort((x, y) => y.cl[y.cl.length - 1].date.localeCompare(x.cl[x.cl.length - 1].date))[0];
      if (best) found = { ...best.a, list: best.cl };
    }
    const interval = sub.interval || found?.interval || "monthly";
    const used = found?.list ?? list;
    const lastAmount = used.length ? -used[used.length - 1].amount : 0;
    const amount = lastAmount || sub.amount || 0;
    if (!amount && !used.length) continue; // t.ex. den andras privata abonnemang: inget att visa
    const item = describe({ charges: used, interval, amount, today });
    // Utan dragningar (eller med en planerad dag) gäller datumet som skrevs in.
    if (sub.next_date && (!item.lastDate || sub.next_date > item.lastDate)) {
      item.nextDate = rollForward(sub.next_date, interval, today);
      item.late = false;
    } else if (!item.nextDate) continue;
    out.push({ id: `s:${sub.id}`, status: "confirmed", name: sub.name, pattern: sub.pattern, subscription: sub, ...item });
  }

  for (const [key, list] of groups) {
    let found = analyzeCharges(list) ? [list] : [];
    if (!found.length && list.length >= 4) found = amountClusters(list).filter((cl) => analyzeCharges(cl));
    for (const cl of found) {
      const { interval } = analyzeCharges(cl);
      const item = describe({ charges: cl, interval, amount: -cl[cl.length - 1].amount, today });
      if (item.late) continue; // har troligen sagts upp
      const id = found.length > 1 ? `k:${key}|${item.amount}` : `k:${key}`;
      out.push({ id, status: "suggested", name: merchantName(key), pattern: key, subscription: null, ...item });
    }
  }

  return out.sort((a, b) => (a.nextDate || "9999").localeCompare(b.nextDate || "9999") || a.name.localeCompare(b.name, "sv"));
}

/** Antal dragningar från nästa (eller väntade) dragning till och med `horizon`. */
function occurrences(item, horizon) {
  let n = 0;
  for (let d = item.nextDate; d && d <= horizon && n < 60; d = nextDate(d, item.interval)) n++;
  return n;
}

/** Summor för en lista med poster. Uteblivna räknas inte; väntade som inte har dragits än räknas som kommande. */
export function recurringTotals(items, today, days = 30) {
  const active = items.filter((i) => !i.late);
  const end = parseISODate(today);
  end.setDate(end.getDate() + days);
  const horizon = toISODate(end);
  return {
    monthly: active.reduce((s, i) => s + i.monthly, 0),
    yearly: active.reduce((s, i) => s + i.yearly, 0),
    upcoming: active.reduce((s, i) => s + i.amount * occurrences(i, horizon), 0),
    count: active.length,
  };
}
