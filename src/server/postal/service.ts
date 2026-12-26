/**
 * Country-aware Postal Intelligence Engine.
 *
 * India (IN) uses the official Department of Posts All India Pincode Directory
 * (GODL-India), sharded into compact static JSON assets served via Cloudflare
 * Workers ASSETS (0 D1 reads/writes, 0 extra Worker bundle bytes, O(1) lookup).
 *
 * Keeps postal validity strictly SEPARATE from Dellivery TMS serviceability.
 */

export type CountryCode = 'IN' | string;

export interface PostalRecord {
  postalCode: string;
  country: CountryCode;
  state: string;
  district: string;
  offices: string[];
  hasDelivery: boolean;
  isRuralOnly: boolean;
}

export interface PostalLookupResult {
  country: CountryCode;
  postalCode: string;
  formatValid: boolean;
  directoryAvailable: boolean;
  exists: boolean;
  record?: PostalRecord;
  formatReason?: string;
}

export interface LocationMatch {
  query: string;
  normalizedQuery: string;
  district: string;
  state: string;
  postalCodes: string[];
  totalCount: number;
}

export interface LocationSearchResult {
  country: CountryCode;
  query: string;
  directoryAvailable: boolean;
  matches: LocationMatch[];
}

export interface LocationConsistencyResult {
  checked: boolean;
  consistent: boolean;
  mentionedLocation?: string;
  actualDistrict?: string;
  actualState?: string;
  suggestedPins?: string[];
}

export interface PostalAssetFetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

export interface PostalLookupOptions {
  country?: CountryCode;
  assets?: PostalAssetFetcher;
  assetOrigin?: string;
}

export interface PostalAdapter {
  readonly countryCode: CountryCode;
  readonly internationalSupported: boolean;
  validateFormat(code: string): { valid: boolean; reason?: string };
  lookupCode(code: string, opts?: PostalLookupOptions): Promise<PostalLookupResult>;
  searchLocation(query: string, opts?: PostalLookupOptions): Promise<LocationSearchResult>;
}

type PinShardPayload = {
  s: string[];
  p: Record<string, [number, string, string[], number, number]>;
};

type LocShardPayload = Record<string, [string[], number, string, string]>;

const MAX_CACHED_SHARDS = 24;
const pinShardCache = new Map<string, PinShardPayload | null>();
const locShardCache = new Map<string, LocShardPayload | null>();

function setBoundedCache<T>(map: Map<string, T>, key: string, value: T): void {
  if (map.size >= MAX_CACHED_SHARDS) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

export function clearPostalCache(): void {
  pinShardCache.clear();
  locShardCache.clear();
}

export function normalizeLocationQuery(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\b(b\.?o\.?|s\.?o\.?|h\.?o\.?|g\.?p\.?o\.?|city|town|village|district|dist\.?|mandal|taluk|tehsil|state)\b/gi, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const CITY_CANONICAL: Record<string, string> = {
  bangalore: 'bengaluru',
  blr: 'bengaluru',
  bombay: 'mumbai',
  bom: 'mumbai',
  madras: 'chennai',
  calcutta: 'kolkata',
  poona: 'pune',
  trivandrum: 'thiruvananthapuram',
  baroda: 'vadodara',
  banaras: 'varanasi',
  benaras: 'varanasi',
  kashi: 'varanasi',
  gurgaon: 'gurugram',
  allahabad: 'prayagraj',
  mysore: 'mysuru',
  mangalore: 'mangaluru',
  cochin: 'kochi',
  vizag: 'visakhapatnam',
  hyd: 'hyderabad',
  secunderabad: 'hyderabad',
  trichy: 'tiruchirappalli',
  kovai: 'coimbatore',
  pondicherry: 'puducherry',
  puducherry: 'pondicherry',
  gulbarga: 'kalaburagi',
  belgaum: 'belagavi',
  hubli: 'hubballi',
  shimoga: 'shivamogga',
  aurangabad: 'chhatrapati sambhajinagar',
};

const STOP_LOCATION_WORDS = new Set([
  'my', 'the', 'this', 'that', 'near', 'hostel', 'college', 'campus', 'office',
  'home', 'house', 'flat', 'room', 'street', 'road', 'area', 'place', 'wrong',
  'right', 'correct', 'different', 'pin', 'pincode', 'code', 'address', 'number',
  'morning', 'afternoon', 'evening', 'tomorrow', 'today', 'yesterday', 'sunday',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'please',
  'main', 'bus', 'stand', 'station', 'gate', 'block', 'sector', 'phase', 'stage',
  'deliver', 'delivery', 'send', 'order', 'staying', 'here', 'there', 'from',
  'with', 'india', 'hindu', 'temple', 'mandir', 'masjid', 'church', 'hospital',
  'school', 'bank', 'atm', 'market', 'mall', 'bazar', 'bazaar', 'shop', 'store',
  'sorry', 'thank', 'thanks', 'yes', 'no', 'okay', 'ok', 'good', 'fine', 'works',
]);

async function loadJsonAsset<T>(
  relativePath: string,
  opts?: PostalLookupOptions
): Promise<{ ok: true; data: T } | { ok: false; missing: boolean }> {
  // 1. Prefer Cloudflare Workers ASSETS binding (zero-cost static asset fetch)
  if (opts?.assets) {
    try {
      const origin = opts.assetOrigin || 'https://assets.local';
      const res = await opts.assets.fetch(`${origin}/postal/${relativePath}`);
      if (res.status === 404) return { ok: false, missing: true };
      if (!res.ok) return { ok: false, missing: false };
      const data = (await res.json()) as T;
      return { ok: true, data };
    } catch {
      return { ok: false, missing: false };
    }
  }

  // 2. Fallback for Node.js tests / offline scripts (never bundled into Worker runtime)
  try {
    const fsModuleName = 'node:fs';
    const pathModuleName = 'node:path';
    const fs = (await import(/* @vite-ignore */ fsModuleName)) as {
      existsSync: (p: string) => boolean;
      readFileSync: (p: string, enc: string) => string;
    };
    const path = (await import(/* @vite-ignore */ pathModuleName)) as {
      resolve: (...parts: string[]) => string;
    };
    const fullPath = path.resolve(process.cwd(), 'src/client/public/postal', relativePath);
    if (!fs.existsSync(fullPath)) return { ok: false, missing: true };
    const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8')) as T;
    return { ok: true, data: parsed };
  } catch {
    return { ok: false, missing: false };
  }
}

async function loadPinShard(prefix: string, opts?: PostalLookupOptions): Promise<{
  available: boolean;
  data: PinShardPayload | null;
}> {
  if (pinShardCache.has(prefix)) {
    return { available: true, data: pinShardCache.get(prefix) ?? null };
  }
  const res = await loadJsonAsset<PinShardPayload>(`pin/${prefix}.json`, opts);
  if (res.ok) {
    setBoundedCache(pinShardCache, prefix, res.data);
    return { available: true, data: res.data };
  }
  if (res.missing) {
    setBoundedCache(pinShardCache, prefix, null);
    return { available: true, data: null };
  }
  return { available: false, data: null };
}

async function loadLocShard(prefix: string, opts?: PostalLookupOptions): Promise<{
  available: boolean;
  data: LocShardPayload | null;
}> {
  if (locShardCache.has(prefix)) {
    return { available: true, data: locShardCache.get(prefix) ?? null };
  }
  const res = await loadJsonAsset<LocShardPayload>(`loc/${prefix}.json`, opts);
  if (res.ok) {
    setBoundedCache(locShardCache, prefix, res.data);
    return { available: true, data: res.data };
  }
  if (res.missing) {
    setBoundedCache(locShardCache, prefix, null);
    return { available: true, data: null };
  }
  return { available: false, data: null };
}

/**
 * India (IN) adapter backed by the official All India Pincode Directory.
 */
export const indiaPostalAdapter: PostalAdapter = {
  countryCode: 'IN',
  internationalSupported: false,

  validateFormat(code: string) {
    const clean = code.trim();
    if (!/^\d{6}$/.test(clean)) {
      return { valid: false, reason: 'Indian PIN codes must be exactly 6 digits.' };
    }
    if (!/^[1-8]\d{5}$/.test(clean)) {
      return { valid: false, reason: 'Indian PIN codes must start with a digit between 1 and 8.' };
    }
    return { valid: true };
  },

  async lookupCode(code: string, opts?: PostalLookupOptions): Promise<PostalLookupResult> {
    const postalCode = code.trim();
    const fmt = this.validateFormat(postalCode);
    if (!fmt.valid) {
      return {
        country: 'IN',
        postalCode,
        formatValid: false,
        directoryAvailable: true,
        exists: false,
        formatReason: fmt.reason,
      };
    }

    const prefix = postalCode.slice(0, 2);
    const shard = await loadPinShard(prefix, opts);
    if (!shard.available) {
      return {
        country: 'IN',
        postalCode,
        formatValid: true,
        directoryAvailable: false,
        exists: false,
      };
    }
    if (!shard.data || !shard.data.p[postalCode]) {
      return {
        country: 'IN',
        postalCode,
        formatValid: true,
        directoryAvailable: true,
        exists: false,
      };
    }

    const [sIdx, district, offices, hasDelivery, isRuralOnly] = shard.data.p[postalCode];
    return {
      country: 'IN',
      postalCode,
      formatValid: true,
      directoryAvailable: true,
      exists: true,
      record: {
        postalCode,
        country: 'IN',
        state: shard.data.s[sIdx] ?? 'India',
        district,
        offices,
        hasDelivery: hasDelivery === 1,
        isRuralOnly: isRuralOnly === 1,
      },
    };
  },

  async searchLocation(query: string, opts?: PostalLookupOptions): Promise<LocationSearchResult> {
    const norm = normalizeLocationQuery(query);
    if (norm.length < 3) {
      return { country: 'IN', query, directoryAvailable: true, matches: [] };
    }

    const canonical = CITY_CANONICAL[norm] ?? norm;
    const prefix = canonical.replace(/[^a-z0-9]/g, '').slice(0, 2);
    if (prefix.length < 2) {
      return { country: 'IN', query, directoryAvailable: true, matches: [] };
    }

    const shard = await loadLocShard(prefix, opts);
    if (!shard.available) {
      return { country: 'IN', query, directoryAvailable: false, matches: [] };
    }
    if (!shard.data) {
      return { country: 'IN', query, directoryAvailable: true, matches: [] };
    }

    const exact = shard.data[canonical] ?? shard.data[norm];
    if (exact) {
      return {
        country: 'IN',
        query,
        directoryAvailable: true,
        matches: [
          {
            query,
            normalizedQuery: canonical,
            postalCodes: exact[0],
            totalCount: exact[1],
            district: exact[2],
            state: exact[3],
          },
        ],
      };
    }

    // Light prefix match fallback within the same tiny shard (max 5 matches)
    const partialMatches: LocationMatch[] = [];
    for (const [key, val] of Object.entries(shard.data)) {
      if (key.startsWith(canonical) || canonical.startsWith(key)) {
        if (Math.abs(key.length - canonical.length) <= 4) {
          partialMatches.push({
            query,
            normalizedQuery: key,
            postalCodes: val[0],
            totalCount: val[1],
            district: val[2],
            state: val[3],
          });
          if (partialMatches.length >= 5) break;
        }
      }
    }

    return {
      country: 'IN',
      query,
      directoryAvailable: true,
      matches: partialMatches,
    };
  },
};

const INTERNATIONAL_FORMAT_PATTERNS: Record<string, { re: RegExp; desc: string }> = {
  US: { re: /^\d{5}(?:-\d{4})?$/, desc: 'US ZIP codes use 5 digits (or ZIP+4).' },
  GB: { re: /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i, desc: 'UK postcodes follow alphanumeric format (e.g. SW1A 1AA).' },
  CA: { re: /^[A-Z]\d[A-Z]\s*\d[A-Z]\d$/i, desc: 'Canadian postal codes follow A1A 1A1 format.' },
  AE: { re: /^\d{4,6}$/, desc: 'UAE uses PO Box numbers.' },
};

const adapterRegistry = new Map<CountryCode, PostalAdapter>([['IN', indiaPostalAdapter]]);

export function registerPostalAdapter(adapter: PostalAdapter): void {
  adapterRegistry.set(adapter.countryCode.toUpperCase(), adapter);
}

export function getPostalAdapter(country: CountryCode = 'IN'): PostalAdapter {
  const code = country.toUpperCase();
  const existing = adapterRegistry.get(code);
  if (existing) return existing;

  // Format-only placeholder adapter for future international datasets (honestly reports unsupported!)
  return {
    countryCode: code,
    internationalSupported: false,
    validateFormat(postal: string) {
      const spec = INTERNATIONAL_FORMAT_PATTERNS[code];
      if (!spec) return { valid: false, reason: `Country ${code} postal format is not yet configured.` };
      return spec.re.test(postal.trim())
        ? { valid: true }
        : { valid: false, reason: spec.desc };
    },
    async lookupCode(postal: string) {
      const fmt = this.validateFormat(postal);
      return {
        country: code,
        postalCode: postal.trim(),
        formatValid: fmt.valid,
        directoryAvailable: false,
        exists: false,
        formatReason: fmt.reason ?? `Verified postal directory for ${code} is not yet integrated.`,
      };
    },
    async searchLocation(query: string) {
      return { country: code, query, directoryAvailable: false, matches: [] };
    },
  };
}

export async function lookupPostalCode(
  code: string,
  opts?: PostalLookupOptions
): Promise<PostalLookupResult> {
  return getPostalAdapter(opts?.country ?? 'IN').lookupCode(code, opts);
}

export async function searchPostalLocation(
  query: string,
  opts?: PostalLookupOptions
): Promise<LocationSearchResult> {
  return getPostalAdapter(opts?.country ?? 'IN').searchLocation(query, opts);
}

/**
 * Extracts likely locality/city candidate tokens from natural customer messages
 * such as "I'm staying at my hostel in Ongole." or "near main bus stand in Hyderabad".
 */
export function extractLocationCandidates(text: string): string[] {
  const candidates: string[] = [];
  const push = (val: string) => {
    const norm = normalizeLocationQuery(val);
    if (norm.length >= 3 && !STOP_LOCATION_WORDS.has(norm) && !/^\d+$/.test(norm)) {
      if (!candidates.includes(norm)) candidates.push(norm);
    }
  };

  // Explicit preposition cue: "in Ongole", "at Hyderabad" (supports multiple clauses like "at my hostel in Ongole")
  const inMatches = text.matchAll(/\b(?:in|at|from|to)\s+([a-zA-Z][a-zA-Z\s]{2,28}?)(?=[.,!?;\n]|$|\s+(?:and|or|in|at|pin|pincode|code|for|tomorrow|today|morning|evening|afternoon))/gi);
  for (const m of inMatches) {
    if (m[1]) push(m[1]);
  }
  const trailingIn = /\bin\s+([a-zA-Z]{3,24})[.,!?\s]*$/i.exec(text.trim());
  if (trailingIn?.[1]) push(trailingIn[1]);

  // Comma-separated address parts (e.g. "rgukt iiit, ongole, 523001")
  // Exclude residential building/colony/street fragments so we never false-match unrelated towns
  const BUILDING_OR_STREET_RE =
    /\b(apartments?|apts?|flat|house|h\.?\s*no\.?|plot|lane|cross|sector|colony|nagar|society|enclave|residency|heights|towers?|complex|floor|building|villa|bhawan|mansion|layout|park|garden|road|rd|street|marg|gali|phase|stage|block|ward|wing|atm|temple|mandir|masjid|church|school|college|hospital|hostel|campus|gate|office)\b/i;
  const parts = text.split(',');
  if (parts.length >= 2) {
    for (const part of parts) {
      const cleaned = part.replace(/\b\d{4,7}\b/g, '').trim();
      if (BUILDING_OR_STREET_RE.test(cleaned)) continue;
      const words = cleaned.split(/\s+/).filter(Boolean);
      if (words.length >= 1 && words.length <= 2) {
        push(cleaned);
      }
    }
  }

  // Single clean alpha word reply (e.g., "Ongole")
  const trimmed = text.trim();
  if (/^[a-zA-Z]{3,24}$/.test(trimmed)) {
    push(trimmed);
  }

  return candidates.slice(0, 3);
}

/**
 * Checks whether a customer-mentioned location is consistent with the official
 * postal record for a given PIN code. Only reports mismatch when we have
 * strong evidence (directory confirms the mentioned city belongs to different PINs).
 */
export async function checkLocationConsistency(
  postalCode: string,
  text: string,
  opts?: PostalLookupOptions
): Promise<LocationConsistencyResult> {
  const lookup = await lookupPostalCode(postalCode, opts);
  if (!lookup.exists || !lookup.record) {
    return { checked: false, consistent: true };
  }

  const record = lookup.record;
  const haystacks = [
    normalizeLocationQuery(record.state),
    normalizeLocationQuery(record.district),
    ...record.offices.map((o) => normalizeLocationQuery(o)),
  ].filter(Boolean);

  const candidates = extractLocationCandidates(text);
  const explicitPrepSet = new Set(
    [...text.matchAll(/\b(?:in|at)\s+([a-zA-Z][a-zA-Z\s]{2,24}?)(?=[.,!?;\n]|$|\s+(?:and|or|pin|pincode|code))/gi)]
      .map((m) => normalizeLocationQuery(m[1]))
  );
  for (const cand of candidates) {
    const canonical = CITY_CANONICAL[cand] ?? cand;
    // Direct match against state, district, or any office in this PIN
    if (
      haystacks.some(
        (h) => h === canonical || h === cand || h.includes(canonical) || canonical.includes(h)
      )
    ) {
      return {
        checked: true,
        consistent: true,
        mentionedLocation: cand,
        actualDistrict: record.district,
        actualState: record.state,
      };
    }

    // Flag a mismatch when the candidate matches a real DISTRICT, canonical major city,
    // multi-PIN town, or explicit "in/at <town>" mention with DIFFERENT PIN codes
    // (prevents false positives from residential colony/apartment names).
    const locRes = await searchPostalLocation(canonical, opts);
    const exactMatch = locRes.matches.find((m) => {
      if (m.normalizedQuery !== canonical || m.postalCodes.length === 0) return false;
      const normMatchDist = normalizeLocationQuery(m.district);
      const isDistrictOrCity =
        normMatchDist === canonical ||
        canonical in CITY_CANONICAL ||
        Object.values(CITY_CANONICAL).includes(canonical) ||
        m.totalCount >= 2 ||
        explicitPrepSet.has(cand);
      return isDistrictOrCity;
    });
    if (exactMatch && !exactMatch.postalCodes.includes(postalCode)) {
      const sameDistrict =
        normalizeLocationQuery(exactMatch.district) === normalizeLocationQuery(record.district);
      if (!sameDistrict) {
        return {
          checked: true,
          consistent: false,
          mentionedLocation: cand,
          actualDistrict: record.district,
          actualState: record.state,
          suggestedPins: exactMatch.postalCodes.slice(0, 5),
        };
      }
    }
  }

  return {
    checked: false,
    consistent: true,
    actualDistrict: record.district,
    actualState: record.state,
  };
}
