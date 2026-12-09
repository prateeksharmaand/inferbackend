/**
 * Parses keyword data pasted or exported from a keyword tool (Semrush Keyword Magic Tool / Keyword Overview /
 * Organic Research exports, or a table copied from the Semrush web app) into rows we can store.
 *
 * Accepts comma, semicolon or tab separated text with a header row. Without a recognisable header every line is
 * read as one keyword, so a plain list also works (the free Semrush plan limits exports; copying works).
 */

export interface ImportedKeyword {
  keyword: string;
  searchVolume?: number;
  difficulty?: number;
  cpc?: number;
  intent?: string;
  serpPosition?: number;
  rankingUrl?: string;
}

export interface ParseResult { rows: ImportedKeyword[]; columns: string[]; skipped: number }

const MAX_KEYWORD = 100;

/** RFC-4180 style parser for one delimiter (quotes, escaped quotes, CRLF). */
export function parseDelimited(text: string, delim: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"' && cell === '') q = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

function detectDelimiter(firstLine: string): string | null {
  const counts = (['\t', ',', ';'] as const).map((d) => [d, firstLine.split(d).length - 1] as const);
  const best = counts.reduce((a, b) => (b[1] > a[1] ? b : a));
  return best[1] > 0 ? best[0] : null;
}

const norm = (h: string) => h.toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z%]+/g, ' ').trim();

type Field = keyof ImportedKeyword;
function fieldFor(header: string): Field | null {
  const h = norm(header);
  if (h === 'keyword' || h === 'keywords' || h === 'search term' || h === 'query') return 'keyword';
  if (h === 'volume' || h === 'search volume' || h === 'avg monthly searches') return 'searchVolume';
  if (h.includes('difficulty') || h === 'kd' || h === 'kd %') return 'difficulty';
  if (h.startsWith('cpc')) return 'cpc';
  if (h === 'intent' || h === 'intents') return 'intent';
  if (h === 'position' || h === 'current position') return 'serpPosition';
  if (h === 'url' || h === 'current url') return 'rankingUrl';
  return null;
}

/** "1,200", "1.2K", "3.4M", "$0.45", "45%" → number; anything else → undefined. */
export function parseNumber(v: string | undefined): number | undefined {
  if (v == null) return undefined;
  const s = v.trim().replace(/[$₹€£,%\s]/g, '');
  const m = s.match(/^(\d+(?:\.\d+)?)([kKmMbB]?)$/);
  if (!m) return undefined;
  const mult = { '': 1, k: 1e3, m: 1e6, b: 1e9 }[m[2].toLowerCase() as '' | 'k' | 'm' | 'b'];
  return Number(m[1]) * mult;
}

const INTENT: Record<string, string> = { i: 'informational', n: 'navigational', c: 'commercial', t: 'transactional', '0': 'commercial', '1': 'informational', '2': 'navigational', '3': 'transactional' };
function parseIntent(v: string | undefined): string | undefined {
  if (!v?.trim()) return undefined;
  const parts = v.split(/[,;/|]+/).map((p) => p.trim().toLowerCase()).filter(Boolean)
    .map((p) => INTENT[p] ?? (Object.values(INTENT).includes(p) ? p : undefined)).filter((p): p is string => !!p);
  return parts.length ? [...new Set(parts)].join(', ').slice(0, 60) : undefined;
}

export function cleanKeyword(v: string | undefined): string {
  return (v ?? '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, MAX_KEYWORD);
}

export function parseKeywordImport(text: string, maxRows = 1500): ParseResult {
  const body = text.replace(/^\uFEFF/, '');
  const firstLine = body.split(/\r?\n/).find((l) => l.trim()) ?? '';
  const delim = detectDelimiter(firstLine);
  const table = delim ? parseDelimited(body, delim) : body.split(/\r?\n/).filter((l) => l.trim()).map((l) => [l]);
  if (!table.length) return { rows: [], columns: [], skipped: 0 };

  const mapping = table[0].map(fieldFor);
  const hasHeader = mapping.includes('keyword');
  const cols: (Field | null)[] = hasHeader ? mapping : ['keyword'];
  const data = hasHeader ? table.slice(1) : table;

  const seen = new Set<string>(); const rows: ImportedKeyword[] = []; let skipped = 0;
  for (const r of data) {
    const get = (f: Field) => { const i = cols.indexOf(f); return i >= 0 ? r[i] : undefined; };
    const keyword = cleanKeyword(get('keyword'));
    if (!keyword || seen.has(keyword) || rows.length >= maxRows) { skipped++; continue; }
    seen.add(keyword);
    const vol = parseNumber(get('searchVolume')); const kd = parseNumber(get('difficulty')); const pos = parseNumber(get('serpPosition'));
    const cpc = parseNumber(get('cpc')); const url = (get('rankingUrl') ?? '').trim();
    rows.push({
      keyword,
      searchVolume: vol === undefined ? undefined : Math.round(vol),
      difficulty: kd === undefined ? undefined : Math.min(100, Math.round(kd)),
      cpc: cpc === undefined ? undefined : Math.min(99_999_999, Math.round(cpc * 100) / 100),
      intent: parseIntent(get('intent')),
      serpPosition: pos === undefined || pos < 1 ? undefined : Math.round(pos),
      rankingUrl: /^https?:\/\//i.test(url) ? url.slice(0, 500) : undefined,
    });
  }
  const columns = [...new Set(cols.filter((c): c is Field => !!c))];
  return { rows, columns, skipped };
}

/** Popularity / competition buckets from vendor numbers, matching the labels the AI research uses. */
export const popularityOf = (volume: number) => (volume >= 10_000 ? 'high' : volume >= 1_000 ? 'medium' : 'low');
export const competitionOf = (kd: number) => (kd >= 70 ? 'high' : kd >= 40 ? 'medium' : 'low');
