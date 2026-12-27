// Stateless extraction from the chat investigator and path search from the relationship workspace.
// Detector matches are text observations. All links require an investigator to save them.
type EntityKind =
  "wallet" | "upi_bank" | "date" | "username" | "email" | "amount" | "location" | "url" | "phone";
export const LINK_RE = /(?:https?:\/\/|www\.|t\.me\/)[^\s<>"'\u0000]+/gi;
const USERNAME_RE = /(?:^|[^\w.@/])(@[a-zA-Z]\w{3,31})/g;
export const findUsernames = (text: string): string[] => Array.from(text.matchAll(USERNAME_RE), (m) => m[1]);
/* ---- Extractors (no regex lookbehinds for Safari < 16.4 compatibility) ---- */

const EMAIL_RE = /(?:^|[^\w.+-])([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,12})(?=$|[^\w.-])/g;
const PHONE_INTL_RE = /(?:^|[^\w+])(\+\d{1,3}[\s.-]?\(?\d{2,5}\)?[\s.-]?\d{3,5}[\s.-]?\d{3,5})(?=$|[^\d])/g;
const PHONE_IN_RE = /(?:^|[^\d])([6-9]\d{4}[\s-]?\d{5})(?=$|[^\d])/g;

const BTC_BECH32 = /\b(bc1[a-z0-9]{25,62})\b/gi;
const BTC_LEGACY = /\b([13][1-9A-HJ-NP-Za-km-z]{25,34})\b/g;
const ETH_RE = /\b(0x[a-fA-F0-9]{40})\b/g;
const TRON_RE = /\b(T[1-9A-HJ-NP-Za-km-z]{33})\b/g;
const LTC_RE = /\b(ltc1[a-z0-9]{25,62})\b/gi;
const TON_RE = /\b([UE]Q[A-Za-z0-9_-]{46})\b/g;

// Indian UPI handles and bank IFSC / account references
const UPI_HANDLES =
  "okicici|okhdfcbank|okaxis|oksbi|ybl|ibl|axl|paytm|upi|apl|fbl|icici|hdfcbank|sbi|kotak|barodampay|waaxis|wahdfcbank|wasbi|waicici|jio|airtel|jupiteraxis|slice|cred|naviaxis|indus|idfcbank|citi|dbs|rbl|yesbank|pnb|boi|federal|postbank|fam|pingpay";
const UPI_RE = new RegExp(`(?:^|[^\\w.-])([a-zA-Z0-9._-]{2,48}@(${UPI_HANDLES}))(?=$|[^\\w])`, "gi");
const IFSC_RE = /\b([A-Z]{4}0[A-Z0-9]{6})\b/g;
const BANK_AC_RE = /\b(?:a\/c|acc(?:ount)?(?:\s*no\.?|\s*#|:)?)\s*([0-9]{9,18})\b/gi;

// Amounts / prices (INR, USD, crypto, Indian lakh/crore, USDT rates)
const AMOUNT_RE =
  /(?:₹|\bRs\.?|\bINR|\bUSD|\bEUR|\bGBP|\$)\s?(\d[\d,]*(?:\.\d{1,4})?(?:\s?(?:k|K|lakh|lac|lakhs|cr|crore|crores|m|M))?)\b|\b(\d[\d,]*(?:\.\d{1,6})?)\s?(usdt|usd|inr|rs\.?|btc|eth|trx|ton|sol|usdc|lakh|lac|lakhs|cr|crore|crores)\b|\b(?:rate|price)\s*[:=@]?\s*(\d{2,3}(?:\.\d{1,2})?)\b/gi;

// Dates & deadlines
const DATE_RE =
  /\b(\d{4}-\d{2}-\d{2}|\d{1,2}[/.-]\d{1,2}[/.-](?:20)?\d{2}|\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*(?:\s+20\d{2})?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+20\d{2})?|deadline\s*(?:is|on|:)?\s*[^\n,.]{2,24}|by\s+(?:tomorrow|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|eod|end of day|\d{1,2}\s*(?:am|pm)))\b/gi;

// Known Indian + major international cities/hubs + airports/landmarks
const LOCATIONS = [
  "mumbai",
  "delhi",
  "new delhi",
  "bangalore",
  "bengaluru",
  "hyderabad",
  "chennai",
  "kolkata",
  "pune",
  "ahmedabad",
  "jaipur",
  "surat",
  "lucknow",
  "kanpur",
  "nagpur",
  "indore",
  "bhopal",
  "patna",
  "chandigarh",
  "gurgaon",
  "gurugram",
  "noida",
  "faridabad",
  "ghaziabad",
  "kochi",
  "cochin",
  "goa",
  "panaji",
  "varanasi",
  "agra",
  "amritsar",
  "ludhiana",
  "jodhpur",
  "udaipur",
  "dehradun",
  "shimla",
  "manali",
  "rishikesh",
  "guwahati",
  "bhubaneswar",
  "ranchi",
  "raipur",
  "dubai",
  "abu dhabi",
  "sharjah",
  "doha",
  "singapore",
  "bangkok",
  "phuket",
  "bali",
  "kuala lumpur",
  "hong kong",
  "london",
  "manchester",
  "paris",
  "berlin",
  "munich",
  "amsterdam",
  "zurich",
  "istanbul",
  "moscow",
  "tokyo",
  "new york",
  "nyc",
  "miami",
  "los angeles",
  "san francisco",
  "toronto",
  "vancouver",
  "sydney",
  "melbourne",
  "india",
  "uae",
  "usa",
  "uk",
  "germany",
  "france",
  "thailand",
  "indonesia",
  "russia",
  "pakistan",
  "nepal",
  "maharashtra",
  "karnataka",
  "kerala",
  "gujarat",
  "rajasthan",
  "punjab",
  "haryana",
  "uttar pradesh",
  "tamil nadu",
  "airport",
  "harbour",
  "old harbour",
  "bandra",
  "andheri",
  "powai",
  "connaught place",
  "koramangala",
  "indiranagar",
];
const LOC_RE = new RegExp(`\\b(${LOCATIONS.sort((a, b) => b.length - a.length).join("|")})\\b`, "gi");

export interface RawEntity {
  kind: EntityKind;
  value: string;
  key: string;
  subtype: string | null;
}

function domainOf(url: string): string {
  try {
    const u = new URL(/^https?:/i.test(url) ? url : `https://${url}`);
    return u.hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return url.slice(0, 60).toLowerCase();
  }
}

export function extractEntitiesFromText(text: string): RawEntity[] {
  if (!text || text.length < 3) return [];
  const out: RawEntity[] = [];
  const seen = new Set<string>();
  const add = (kind: EntityKind, value: string, keyVal: string, subtype: string | null = null) => {
    const clean = value.trim();
    if (!clean) return;
    const key = `${kind}:${keyVal}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ kind, value: clean, key, subtype });
  };

  // URLs first (so we strip URLs before scanning wallets/phones to cut false positives)
  let stripped = text;
  if (text.includes("/") || text.includes("www.")) {
    LINK_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = LINK_RE.exec(text)) !== null) {
      const raw = m[0].replace(/[).,!?;:\]]+$/, "");
      const dom = domainOf(raw);
      add("url", dom, dom, raw.includes("t.me/") ? "telegram" : "web");
    }
    stripped = text.replace(LINK_RE, (u) => " ".repeat(u.length));
  }

  // Emails & UPI
  if (stripped.includes("@")) {
    UPI_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = UPI_RE.exec(stripped)) !== null) {
      add("upi_bank", m[1].toLowerCase(), m[1].toLowerCase(), "UPI");
    }
    EMAIL_RE.lastIndex = 0;
    while ((m = EMAIL_RE.exec(stripped)) !== null) {
      const em = m[1].toLowerCase();
      // Skip if already matched as UPI
      if (!seen.has(`upi_bank:${em}`)) add("email", em, em, "email");
    }
    for (const u of findUsernames(stripped)) {
      const low = u.toLowerCase();
      // Skip UPI handles
      if (!seen.has(`upi_bank:${low.slice(1)}`)) add("username", u, low, "@handle");
    }
  }

  // Wallets
  if (stripped.length >= 26) {
    for (const [re, sub] of [
      [ETH_RE, "ETH/ERC20"],
      [TRON_RE, "TRON/TRC20"],
      [BTC_BECH32, "BTC"],
      [LTC_RE, "LTC"],
      [TON_RE, "TON"],
      [BTC_LEGACY, "BTC"],
    ] as [RegExp, string][]) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(stripped)) !== null) {
        const w = m[1];
        // Guard against random plain-english or all-lowercase words matching legacy BTC
        if (sub === "BTC" && !re.source.includes("bc1") && !/[0-9]/.test(w)) continue;
        add("wallet", w, w.toLowerCase(), sub);
      }
    }
  }

  // IFSC & bank account
  if (stripped.length >= 11 && /[A-Z]{4}0/.test(stripped)) {
    IFSC_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = IFSC_RE.exec(stripped)) !== null) add("upi_bank", m[1], m[1].toLowerCase(), "IFSC");
  }
  if (/a\/c|acc/i.test(stripped)) {
    BANK_AC_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = BANK_AC_RE.exec(stripped)) !== null) add("upi_bank", `A/C ${m[1]}`, `ac:${m[1]}`, "BANK_AC");
  }

  // Phones (ignore very long digit strings like wallet chunks or Telegram timestamps)
  if (/\d/.test(stripped)) {
    PHONE_INTL_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = PHONE_INTL_RE.exec(stripped)) !== null) {
      const digits = m[1].replace(/[^\d]/g, "");
      if (digits.length >= 10 && digits.length <= 15) {
        add("phone", m[1].trim(), `+${digits}`, "intl");
      }
    }
    PHONE_IN_RE.lastIndex = 0;
    while ((m = PHONE_IN_RE.exec(stripped)) !== null) {
      const digits = m[1].replace(/[^\d]/g, "");
      if (digits.length === 10 && !seen.has(`phone:+91${digits}`) && !seen.has(`phone:+${digits}`)) {
        add("phone", `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`, `+91${digits}`, "IN");
      }
    }

    // Amounts & prices
    AMOUNT_RE.lastIndex = 0;
    while ((m = AMOUNT_RE.exec(stripped)) !== null) {
      const raw = m[0].replace(/\s+/g, " ").trim();
      const sub = m[3]
        ? m[3].toUpperCase().replace(/\.$/, "")
        : raw.startsWith("₹") || /inr|rs/i.test(raw)
          ? "INR"
          : raw.startsWith("$") || /usd/i.test(raw)
            ? "USD"
            : "RATE";
      add("amount", raw, raw.toLowerCase(), sub);
    }

    // Dates / deadlines
    DATE_RE.lastIndex = 0;
    while ((m = DATE_RE.exec(stripped)) !== null) {
      const raw = m[0].replace(/\s+/g, " ").trim();
      // Filter bare numbers/short noise
      if (raw.length >= 5)
        add("date", raw, raw.toLowerCase(), /deadline|by /i.test(raw) ? "deadline" : "date");
    }
  }

  // Locations
  LOC_RE.lastIndex = 0;
  let lm: RegExpExecArray | null;
  while ((lm = LOC_RE.exec(stripped)) !== null) {
    const raw = lm[1];
    const title = raw.replace(/\b\w/g, (ch) => ch.toUpperCase());
    add("location", title, raw.toLowerCase(), "place");
  }

  return out;
}

export type CaseConnection = { id: string; source: string; target: string; origin: string; label: string };
export function shortestCasePath(
  connections: CaseConnection[],
  from: string,
  to: string,
): { nodes: string[]; edges: string[] } | null {
  if (!from || !to || from === to) return null;
  const adjacency = new Map<string, Array<{ node: string; edge: string }>>();
  for (const link of connections) {
    if (link.origin === "contained") continue;
    const left = adjacency.get(link.source) || [];
    left.push({ node: link.target, edge: link.id });
    adjacency.set(link.source, left);
    const right = adjacency.get(link.target) || [];
    right.push({ node: link.source, edge: link.id });
    adjacency.set(link.target, right);
  }
  const queue = [from];
  const previous = new Map<string, { node: string; edge: string } | null>([[from, null]]);
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const current = queue[cursor];
    for (const next of adjacency.get(current) || []) {
      if (previous.has(next.node)) continue;
      previous.set(next.node, { node: current, edge: next.edge });
      if (next.node === to) {
        const nodes = [to];
        const edges: string[] = [];
        let step = to;
        while (step !== from) {
          const parent = previous.get(step);
          if (!parent) return null;
          nodes.unshift(parent.node);
          edges.unshift(parent.edge);
          step = parent.node;
        }
        return { nodes, edges };
      }
      queue.push(next.node);
    }
  }
  return null;
}
export const initialQuestions: Array<[string, string]> = [
  ["scope", "What specific event or allegation is being examined?"],
  ["sources", "Which original exports and date ranges are available?"],
  ["identity", "Which sender identities, aliases, and timestamps still need verification?"],
  ["support", "Which sources support or contradict each key account?"],
  ["gaps", "What missing records or time periods could change the interpretation?"],
  ["corroboration", "What independent records or people could corroborate the account?"],
  ["corrections", "Which earlier assumptions or summaries need correction?"],
];
