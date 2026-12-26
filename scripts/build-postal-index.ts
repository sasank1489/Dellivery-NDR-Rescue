/**
 * Reproducible offline builder for the compact, sharded All India Pincode Directory
 * static assets served via Cloudflare Workers ASSETS (₹0 free tier, 0 D1 reads/writes).
 *
 * Usage:
 *   npx tsx scripts/build-postal-index.ts
 *   POSTAL_CSV_PATH=/path/to/pincode.csv npx tsx scripts/build-postal-index.ts
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const CSV_PATH = resolve(
  process.cwd(),
  process.env.POSTAL_CSV_PATH || '.local/postal/pincode.csv'
);
const OUT_DIR = resolve(process.cwd(), 'src/client/public/postal');
const PIN_DIR = join(OUT_DIR, 'pin');
const LOC_DIR = join(OUT_DIR, 'loc');

const CITY_ALIASES: Record<string, string[]> = {
  bengaluru: ['bangalore', 'blr'],
  mumbai: ['bombay', 'bom'],
  chennai: ['madras'],
  kolkata: ['calcutta'],
  pune: ['poona'],
  thiruvananthapuram: ['trivandrum'],
  vadodara: ['baroda'],
  varanasi: ['banaras', 'benaras', 'kashi'],
  gurugram: ['gurgaon'],
  prayagraj: ['allahabad'],
  mysuru: ['mysore'],
  mangaluru: ['mangalore'],
  kochi: ['cochin'],
  visakhapatnam: ['vizag'],
  hyderabad: ['hyd', 'secunderabad'],
  ongole: ['ongol'],
  vijayawada: ['bezawada'],
  tiruchirappalli: ['trichy'],
  coimbatore: ['kovai'],
  puducherry: ['pondicherry'],
  kalaburagi: ['gulbarga'],
  belagavi: ['belgaum'],
  hubballi: ['hubli'],
  shivamogga: ['shimoga'],
  'chhatrapati sambhajinagar': ['aurangabad'],
  dharashiv: ['osmanabad'],
};

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  fields.push(cur.trim());
  return fields;
}

function normalizeLocation(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\b(b\.?o\.?|s\.?o\.?|h\.?o\.?|g\.?p\.?o\.?|sub\s+office|branch\s+office|head\s+office)\b/gi, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanOfficeName(raw: string): string {
  return raw
    .replace(/\s+(B\.?O\.?|S\.?O\.?|H\.?O\.?)$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function toTitleCase(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\b([a-z])/g, (m) => m.toUpperCase())
    .replace(/\bOf\b/g, 'of')
    .replace(/\bAnd\b/g, 'and')
    .trim();
}

interface PinAccumulator {
  state: string;
  district: string;
  circle: string;
  offices: Set<string>;
  priorityOffices: string[]; // HO / SO first
  hasDelivery: boolean;
  hasUrban: boolean;
  hasRural: boolean;
}

interface LocAccumulator {
  pins: Set<string>;
  districts: Set<string>;
  states: Set<string>;
}

function main() {
  if (!existsSync(CSV_PATH)) {
    throw new Error(
      `Official pincode CSV not found at ${CSV_PATH}. Download it first or set POSTAL_CSV_PATH.`
    );
  }

  const content = readFileSync(CSV_PATH, 'utf8');
  const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const header = parseCsvLine(lines[0]).map((h) => h.toLowerCase());

  const idx = {
    circle: header.indexOf('circlename'),
    region: header.indexOf('regionname'),
    division: header.indexOf('divisionname'),
    office: header.indexOf('officename'),
    pincode: header.indexOf('pincode'),
    officeType: header.indexOf('officetype'),
    delivery: header.indexOf('delivery'),
    district: header.indexOf('district'),
    state: header.indexOf('statename'),
  };

  if (idx.pincode < 0 || idx.office < 0 || idx.state < 0) {
    throw new Error(`Unexpected CSV header: ${header.join(', ')}`);
  }

  const pins = new Map<string, PinAccumulator>();
  const locIndex = new Map<string, LocAccumulator>();
  const statesSet = new Set<string>();
  const districtsSet = new Set<string>();

  let totalRecords = 0;
  let skippedInvalidPin = 0;
  let ruralRecords = 0;
  let urbanRecords = 0;

  const addLoc = (key: string, pin: string, district: string, state: string) => {
    if (!key || key.length < 3 || /^\d+$/.test(key)) return;
    let entry = locIndex.get(key);
    if (!entry) {
      entry = { pins: new Set(), districts: new Set(), states: new Set() };
      locIndex.set(key, entry);
    }
    entry.pins.add(pin);
    if (district) entry.districts.add(district);
    if (state) entry.states.add(state);
  };

  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    const rawPin = (cols[idx.pincode] || '').replace(/\D/g, '');
    if (!/^[1-8]\d{5}$/.test(rawPin)) {
      skippedInvalidPin++;
      continue;
    }

    const rawOffice = cols[idx.office] || '';
    const officeType = (cols[idx.officeType] || '').toUpperCase();
    const delivery = (cols[idx.delivery] || '').toLowerCase();
    const rawState = cols[idx.state] || '';
    const rawDistrict = cols[idx.district] || '';
    const circle = cols[idx.circle] || '';

    const state = rawState ? toTitleCase(rawState) : 'Unknown';
    const district = rawDistrict && rawDistrict !== 'NA' ? toTitleCase(rawDistrict) : '';
    const office = cleanOfficeName(rawOffice);
    const isRural = officeType === 'BO' || /\bB\.?O\.?$/i.test(rawOffice);
    const isUrban = officeType === 'SO' || officeType === 'HO' || /\b(S\.?O\.?|H\.?O\.?)$/i.test(rawOffice);
    const isDelivery = delivery === 'delivery';

    totalRecords++;
    if (isRural) ruralRecords++;
    if (isUrban) urbanRecords++;
    if (state !== 'Unknown') statesSet.add(state);
    if (district) districtsSet.add(`${state}:${district}`);

    let acc = pins.get(rawPin);
    if (!acc) {
      acc = {
        state,
        district,
        circle,
        offices: new Set(),
        priorityOffices: [],
        hasDelivery: false,
        hasUrban: false,
        hasRural: false,
      };
      pins.set(rawPin, acc);
    } else if (!acc.district && district) {
      acc.district = district;
    }

    if (isDelivery) acc.hasDelivery = true;
    if (isUrban) acc.hasUrban = true;
    if (isRural) acc.hasRural = true;

    if (office && !acc.offices.has(office)) {
      acc.offices.add(office);
      if (isUrban && acc.priorityOffices.length < 6) {
        acc.priorityOffices.push(office);
      }
    }

    // Index normalized office name and district for locality lookup
    const normOffice = normalizeLocation(rawOffice);
    addLoc(normOffice, rawPin, district, state);
    if (district) {
      const normDist = normalizeLocation(district);
      addLoc(normDist, rawPin, district, state);
      const aliases = CITY_ALIASES[normDist];
      if (aliases) {
        for (const a of aliases) addLoc(a, rawPin, district, state);
      }
    }
    const officeAliases = CITY_ALIASES[normOffice];
    if (officeAliases) {
      for (const a of officeAliases) addLoc(a, rawPin, district, state);
    }
  }

  // Clean and recreate output folders
  rmSync(OUT_DIR, { recursive: true, force: true });
  mkdirSync(PIN_DIR, { recursive: true });
  mkdirSync(LOC_DIR, { recursive: true });

  // 1. Write 2-digit PIN prefix shards
  const pinShards = new Map<string, Record<string, PinAccumulator>>();
  for (const [pin, acc] of pins) {
    const prefix = pin.slice(0, 2);
    let shard = pinShards.get(prefix);
    if (!shard) {
      shard = {};
      pinShards.set(prefix, shard);
    }
    shard[pin] = acc;
  }

  let totalPinBytes = 0;
  let maxPinShardBytes = 0;
  for (const [prefix, entries] of pinShards) {
    const stateList: string[] = [];
    const stateIdxMap = new Map<string, number>();
    const compactPins: Record<string, [number, string, string[], number, number]> = {};

    for (const [pin, acc] of Object.entries(entries)) {
      let sIdx = stateIdxMap.get(acc.state);
      if (sIdx === undefined) {
        sIdx = stateList.length;
        stateIdxMap.set(acc.state, sIdx);
        stateList.push(acc.state);
      }
      // Prioritize HO/SO offices first, then representative BO offices (cap 15 per PIN to keep shards tiny)
      const allOffices = [...acc.priorityOffices];
      for (const off of acc.offices) {
        if (allOffices.length >= 15) break;
        if (!allOffices.includes(off)) allOffices.push(off);
      }
      compactPins[pin] = [
        sIdx,
        acc.district,
        allOffices,
        acc.hasDelivery ? 1 : 0,
        acc.hasRural && !acc.hasUrban ? 1 : 0,
      ];
    }

    const json = JSON.stringify({ s: stateList, p: compactPins });
    totalPinBytes += json.length;
    if (json.length > maxPinShardBytes) maxPinShardBytes = json.length;
    writeFileSync(join(PIN_DIR, `${prefix}.json`), json);
  }

  // 2. Write 2-char location prefix shards
  const locShards = new Map<string, Record<string, [string[], number, string, string]>>();
  for (const [key, acc] of locIndex) {
    const cleanPrefix = key.replace(/[^a-z0-9]/g, '').slice(0, 2);
    if (cleanPrefix.length < 2) continue;
    let shard = locShards.get(cleanPrefix);
    if (!shard) {
      shard = {};
      locShards.set(cleanPrefix, shard);
    }
    const sortedPins = [...acc.pins].sort();
    const topState = [...acc.states][0] || '';
    const topDistrict = [...acc.districts][0] || '';
    shard[key] = [sortedPins.slice(0, 12), sortedPins.length, topDistrict, topState];
  }

  let totalLocBytes = 0;
  let maxLocShardBytes = 0;
  for (const [prefix, entries] of locShards) {
    const json = JSON.stringify(entries);
    totalLocBytes += json.length;
    if (json.length > maxLocShardBytes) maxLocShardBytes = json.length;
    writeFileSync(join(LOC_DIR, `${prefix}.json`), json);
  }

  const states = [...statesSet].sort();
  const metadata = {
    version: '1.0.0',
    source:
      'Department of Posts, Ministry of Communications, Government of India — All India Pincode Directory',
    officialResourceUrl:
      'https://data.gov.in/resource/all-india-pincode-directory-till-last-month',
    officialCatalogUrl:
      'https://data.gov.in/catalog/all-india-pincode-directory-through-webservice',
    upstreamLicence: 'Government Open Data License - India (GODL-India)',
    upstreamLicenceUrl: 'https://data.gov.in/government-open-data-license-india',
    mirrorRepoUrl: 'https://github.com/dropdevrahul/pincodes-india',
    mirrorSourceUrl:
      'https://raw.githubusercontent.com/dropdevrahul/pincodes-india/main/pincode.csv',
    mirrorLicence: 'MIT License',
    mirrorLicenceUrl: 'https://github.com/dropdevrahul/pincodes-india/blob/main/LICENSE',
    mirrorCommitSha: 'd26206918dd2fb9f155bfba18de0421bd5fa0ca8',
    mirrorCommitDate: '2024-05-05T10:14:52Z',
    upstreamSnapshotDate: null,
    upstreamSnapshotDateStatus: 'unknown_unverified',
    sourceFileSizeBytes: 23760720,
    sourceSha256: '84AF12FA29ADDDEDFA9ADDCF46546000D89D2E2899B2993DC88050FAFC8861E2',
    indexGeneratedAt: new Date().toISOString(),
    isHistoricalThirdPartySnapshot: true,
    disclaimer:
      'Transformed historical snapshot obtained through a third-party GitHub mirror (dropdevrahul/pincodes-india). Not guaranteed to be current, complete, or endorsed by the Department of Posts or the Government of India. indexGeneratedAt reflects only local index build time, not upstream postal data freshness.',
    totalRecords,
    skippedInvalidPin,
    uniquePincodes: pins.size,
    ruralOfficeRecords: ruralRecords,
    urbanOfficeRecords: urbanRecords,
    stateAndUtCount: states.length,
    districtCount: districtsSet.size,
    states,
    pinShardCount: pinShards.size,
    locShardCount: locShards.size,
    totalPinAssetBytes: totalPinBytes,
    totalLocAssetBytes: totalLocBytes,
    maxPinShardBytes,
    maxLocShardBytes,
  };

  writeFileSync(join(OUT_DIR, 'metadata.json'), JSON.stringify(metadata, null, 2));
  console.log(JSON.stringify(metadata, null, 2));
}

main();
