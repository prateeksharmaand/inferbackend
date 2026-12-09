import { Injectable, Logger } from '@nestjs/common';
import { AttributionSource, Prisma } from '@prisma/client';
import { AuditService } from '../../common/audit.service';
import { AppError, notFound } from '../../common/errors';
import { PrismaService, Tx } from '../../common/prisma.service';
import { StoreService } from '../store/store.service';
import { competitionOf, parseKeywordImport, popularityOf } from './keyword-import';

const DAY = 86_400_000;
const GSC_SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const GSC_PAGE = 25_000;
const IMPORT_CHUNK = 200;
const iso = (d: Date) => d.toISOString().slice(0, 10);

interface Agg { clicks: number; impressions: number; position: number | null }
export interface QueryRow extends Agg { query: string }
export interface PageRow extends Agg { page: string }

/**
 * Organic (free) marketing data per app:
 *  - keyword data pasted or exported from Semrush (the free plan has no API; we never scrape it), stored in
 *    keyword_research next to the AI estimates, and
 *  - Google Search Console performance for the app's website, pulled daily with a service account that the
 *    owner adds to the Search Console property as a (restricted) user.
 */
@Injectable()
export class SeoService {
  private log = new Logger('Seo');
  constructor(private prisma: PrismaService, private audit: AuditService, private store: StoreService) {}

  /** `https://site/` (URL-prefix property) or `sc-domain:example.com` (domain property). */
  static normalizeSiteUrl(raw: string): string {
    const v = (raw ?? '').trim();
    const dom = v.match(/^sc-domain:([a-z0-9.-]+\.[a-z]{2,})$/i);
    if (dom) return `sc-domain:${dom[1].toLowerCase()}`;
    let u: URL;
    try { u = new URL(v); } catch { throw new AppError('Search Console property must be a URL like https://example.com/ or sc-domain:example.com', 400, 'invalid_site_url'); }
    if (!['http:', 'https:'].includes(u.protocol) || u.search || u.hash) throw new AppError('Search Console property must be a plain http(s) URL or sc-domain:example.com', 400, 'invalid_site_url');
    return `${u.origin}${u.pathname.endsWith('/') ? u.pathname : `${u.pathname}/`}`;
  }

  // ── Keyword import (Semrush export / pasted table / plain list) ──
  async importKeywords(orgId: string, userId: string, appId: string, dto: { text: string; country?: string; source?: string }) {
    const app = await this.prisma.tenant(orgId, userId, (tx) => tx.application.findFirst({ where: { id: appId, organizationId: orgId, deletedAt: null }, select: { id: true, organization: { select: { country: true } } } }));
    if (!app) throw notFound('Application');
    const country = (dto.country ?? app.organization.country).toUpperCase();
    if (!/^[A-Z]{2}$/.test(country)) throw new AppError('Country must be a two-letter code, e.g. IN or US', 400, 'invalid_country');
    const source = dto.source === 'other' ? 'import' : 'semrush';
    const parsed = parseKeywordImport(dto.text);
    if (!parsed.rows.length) throw new AppError('No keywords found. Paste a Semrush export or table with a “Keyword” column, or one keyword per line.', 400, 'nothing_to_import');

    const existing = new Set((await this.prisma.tenant(orgId, userId, (tx) => tx.keywordResearch.findMany({ where: { applicationId: appId, country, keyword: { in: parsed.rows.map((r) => r.keyword) } }, select: { keyword: true } }))).map((k) => k.keyword));
    const now = new Date();
    for (let i = 0; i < parsed.rows.length; i += IMPORT_CHUNK) {
      await this.prisma.tenant(orgId, userId, async (tx) => {
        for (const r of parsed.rows.slice(i, i + IMPORT_CHUNK)) {
          // Only overwrite what this import actually carries; a plain list must not wipe earlier volumes.
          const vendor = {
            ...(r.searchVolume !== undefined ? { searchVolume: r.searchVolume, estimatedPopularity: popularityOf(r.searchVolume) } : {}),
            ...(r.difficulty !== undefined ? { difficulty: r.difficulty, competition: competitionOf(r.difficulty) } : {}),
            ...(r.cpc !== undefined ? { cpc: new Prisma.Decimal(r.cpc) } : {}),
            ...(r.intent !== undefined ? { intent: r.intent } : {}),
            ...(r.serpPosition !== undefined ? { serpPosition: r.serpPosition } : {}),
            ...(r.rankingUrl !== undefined ? { rankingUrl: r.rankingUrl } : {}),
            importedAt: now,
          };
          await tx.keywordResearch.upsert({
            where: { applicationId_country_keyword: { applicationId: appId, country, keyword: r.keyword } },
            create: { organizationId: orgId, applicationId: appId, country, keyword: r.keyword, relevance: new Prisma.Decimal(0.5), source, ...vendor },
            update: vendor,
          });
        }
      });
    }
    const created = parsed.rows.filter((r) => !existing.has(r.keyword)).length;
    await this.audit.record({ organizationId: orgId, actorUserId: userId, actor: `user:${userId}`, action: 'seo.keywords_imported', entityType: 'application', entityId: appId, after: { source, country, rows: parsed.rows.length, created, columns: parsed.columns } });
    return { imported: parsed.rows.length, created, updated: parsed.rows.length - created, skipped: parsed.skipped, columns: parsed.columns, country };
  }

  async deleteKeyword(orgId: string, userId: string, appId: string, id: string) {
    await this.prisma.tenant(orgId, userId, async (tx) => {
      const r = await tx.keywordResearch.deleteMany({ where: { id, applicationId: appId, organizationId: orgId } });
      if (!r.count) throw notFound('Keyword');
    });
  }

  // ── Search Console pull ──
  /** Pulls date × query × page × country. First pull backfills 90 days; later pulls refresh the last 10 (fresh data settles). */
  async pullSearchConsole(src: AttributionSource, serviceAccountJson: string | undefined) {
    if (!serviceAccountJson) throw new AppError('Add a Google service account JSON, and add its client_email as a user on the Search Console property', 400, 'secret_required');
    const siteUrl = SeoService.normalizeSiteUrl(String((src.config as Record<string, string>).siteUrl ?? ''));
    const token = await this.store.googleServiceToken(serviceAccountJson, GSC_SCOPE);
    const end = new Date(); const start = new Date(end.getTime() - (src.lastSyncedAt ? 10 : 90) * DAY);
    const rows: Prisma.SearchQueryDailyCreateManyInput[] = [];
    for (let startRow = 0; startRow < GSC_PAGE * 8; startRow += GSC_PAGE) {
      const r = await fetch(`https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(60_000),
        body: JSON.stringify({ startDate: iso(start), endDate: iso(end), dimensions: ['date', 'query', 'page', 'country'], rowLimit: GSC_PAGE, startRow, dataState: 'all' }),
      });
      if (r.status === 403) {
        let sa: { client_email?: string; project_id?: string } = {};
        try { sa = JSON.parse(serviceAccountJson); } catch { /* reported by googleServiceToken */ }
        const body = await r.text();
        let googleMsg = '';
        try { googleMsg = (JSON.parse(body) as { error?: { message?: string } }).error?.message ?? ''; } catch { googleMsg = body; }
        // Two different causes share HTTP 403: the API is off in the service account's project, or the account lacks access.
        if (/has not been used|is disabled|SERVICE_DISABLED|accessNotConfigured/i.test(body)) {
          throw new AppError(`The Google Search Console API is not enabled in Google Cloud project “${sa.project_id ?? 'of this service account'}”. Enable it at https://console.cloud.google.com/apis/library/searchconsole.googleapis.com?project=${encodeURIComponent(sa.project_id ?? '')}, wait a few minutes, then pull again.`, 502, 'provider_api_disabled');
        }
        throw new AppError(`Search Console refused access to ${siteUrl}. Add ${sa.client_email ?? 'the service account'} as a user (Restricted is enough) under Settings → Users and permissions for that exact property. Google said: ${googleMsg.slice(0, 160)}`, 502, 'provider_permission');
      }
      if (!r.ok) throw new AppError(`Search Console ${r.status}: ${(await r.text()).slice(0, 200)}`, 502, 'provider_error');
      const page = ((await r.json()) as { rows?: { keys: string[]; clicks: number; impressions: number; position: number }[] }).rows ?? [];
      for (const x of page) {
        const [date, query, url, country] = x.keys;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
        rows.push({ organizationId: src.organizationId, applicationId: src.applicationId, date: new Date(`${date}T00:00:00Z`), query: query.slice(0, 300), page: url.slice(0, 500), country: (country || 'zzz').slice(0, 3).toLowerCase(), clicks: Math.round(x.clicks), impressions: Math.round(x.impressions), position: new Prisma.Decimal(Math.round(x.position * 100) / 100) });
      }
      if (page.length < GSC_PAGE) break;
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.searchQueryDaily.deleteMany({ where: { applicationId: src.applicationId, date: { gte: new Date(`${iso(start)}T00:00:00Z`) } } });
      for (let i = 0; i < rows.length; i += 5000) await tx.searchQueryDaily.createMany({ data: rows.slice(i, i + 5000), skipDuplicates: true });
    }, { timeout: 120_000 });
    return { siteUrl, rows: rows.length, from: iso(start), to: iso(end) };
  }

  // ── Reads ──
  /** Search Console summary over the last `days` days of available data (Search Console lags 2–3 days). */
  private async searchSummary(tx: Tx, appId: string, days: number) {
    const last = await tx.searchQueryDaily.findFirst({ where: { applicationId: appId }, orderBy: { date: 'desc' }, select: { date: true } });
    if (!last) return null;
    const from = new Date(last.date.getTime() - (days - 1) * DAY);
    const agg = Prisma.sql`SUM(clicks)::int AS clicks, SUM(impressions)::int AS impressions, ROUND(SUM(position * impressions) / NULLIF(SUM(impressions), 0), 1)::float8 AS position`;
    const where = Prisma.sql`"applicationId" = ${appId}::uuid AND date >= ${from}::date`;
    const [totals, queries, pages, daily, striking] = await Promise.all([
      tx.$queryRaw<Agg[]>`SELECT ${agg} FROM search_query_daily WHERE ${where}`,
      tx.$queryRaw<QueryRow[]>`SELECT query, ${agg} FROM search_query_daily WHERE ${where} GROUP BY query ORDER BY 2 DESC, 3 DESC LIMIT 50`,
      tx.$queryRaw<PageRow[]>`SELECT page, ${agg} FROM search_query_daily WHERE ${where} GROUP BY page ORDER BY 2 DESC, 3 DESC LIMIT 25`,
      tx.$queryRaw<(Agg & { date: Date })[]>`SELECT date, ${agg} FROM search_query_daily WHERE ${where} GROUP BY date ORDER BY date`,
      // "Striking distance": already on page 1–2 with real impressions; a better page or a few links can move these.
      tx.$queryRaw<QueryRow[]>`SELECT * FROM (SELECT query, ${agg} FROM search_query_daily WHERE ${where} GROUP BY query) q WHERE position BETWEEN 4 AND 20 AND impressions >= 10 ORDER BY impressions DESC LIMIT 25`,
    ]);
    const t = totals[0] ?? { clicks: 0, impressions: 0, position: null };
    return {
      from: iso(from), to: iso(last.date), days,
      totals: { clicks: t.clicks ?? 0, impressions: t.impressions ?? 0, ctr: t.impressions ? (t.clicks ?? 0) / t.impressions : 0, position: t.position },
      topQueries: queries, topPages: pages, striking, daily: daily.map((d) => ({ ...d, date: iso(d.date) })),
    };
  }

  /**
   * Keywords people search for (AI web research + any imported vendor data) where the site has no Search Console
   * impressions yet: pages or posts to write. Measured volumes first (by volume, easier first on ties), then AI
   * estimates (popularity, then relevance). Updated by every research run and Search Console pull.
   */
  async gapsFor(tx: Tx, appId: string, hasSearchData: boolean) {
    const keywords = await tx.keywordResearch.findMany({ where: { applicationId: appId }, select: { keyword: true, source: true, searchVolume: true, difficulty: true, serpPosition: true, estimatedPopularity: true, competition: true, relevance: true, importedAt: true } });
    const seen = new Set(keywords.length && hasSearchData ? (await tx.$queryRaw<{ q: string }[]>`
      SELECT DISTINCT lower(query) AS q FROM search_query_daily WHERE "applicationId" = ${appId}::uuid AND lower(query) = ANY(${keywords.map((k) => k.keyword)}::text[])`).map((r) => r.q) : []);
    const POP: Record<string, number> = { high: 3, medium: 2, low: 1 };
    const gaps = keywords.filter((k) => !seen.has(k.keyword) && !k.serpPosition && k.searchVolume !== 0)
      .map((k) => ({ keyword: k.keyword, source: k.source, searchVolume: k.searchVolume, difficulty: k.difficulty, estimatedPopularity: k.estimatedPopularity, competition: k.competition, relevance: Number(k.relevance) }))
      .sort((a, b) => (b.searchVolume == null ? 0 : 1) - (a.searchVolume == null ? 0 : 1) || (b.searchVolume ?? 0) - (a.searchVolume ?? 0) || (a.difficulty ?? 100) - (b.difficulty ?? 100)
        || (POP[b.estimatedPopularity] ?? 0) - (POP[a.estimatedPopularity] ?? 0) || b.relevance - a.relevance);
    return { gaps, totalKeywords: keywords.length, importedKeywords: keywords.filter((k) => k.importedAt).length };
  }

  async summary(orgId: string, userId: string, appId: string, days = 28) {
    return this.prisma.tenant(orgId, userId, async (tx) => {
      const app = await tx.application.findFirst({ where: { id: appId, organizationId: orgId, deletedAt: null }, select: { id: true, name: true, websiteUrl: true, seoPathPrefix: true } });
      if (!app) throw notFound('Application');
      const [source, search] = await Promise.all([
        tx.attributionSource.findUnique({ where: { applicationId_provider: { applicationId: appId, provider: 'SEARCH_CONSOLE' } }, select: { id: true, config: true, status: true, statusDetail: true, lastSyncedAt: true } }),
        this.searchSummary(tx, appId, days),
      ]);
      const { gaps: all, totalKeywords, importedKeywords } = await this.gapsFor(tx, appId, !!search);
      const pages = new Map((await tx.seoPage.findMany({ where: { applicationId: appId }, select: { id: true, keyword: true, status: true, slug: true } })).map((p) => [p.keyword, p]));
      const live = (p: { status: string; slug: string }) => (p.status === 'PUBLISHED' && app.websiteUrl ? `${app.websiteUrl}${app.seoPathPrefix}/${p.slug}` : null);
      const gaps = all.slice(0, 25).map((g) => { const p = pages.get(g.keyword); return { ...g, page: p ? { ...p, liveUrl: live(p) } : null }; });
      return { app, searchConsole: source ? { ...source, siteUrl: (source.config as Record<string, string>).siteUrl } : null, search, gaps, totalKeywords, importedKeywords };
    });
  }

  /** Compact SEO facts for the AI agents (research, ASO, strategy, growth). Null when nothing is imported or connected. */
  async agentContext(orgId: string, appId: string) {
    return this.prisma.tenant(orgId, null, async (tx) => {
      const [keywords, search] = await Promise.all([
        tx.keywordResearch.findMany({ where: { applicationId: appId, importedAt: { not: null } }, orderBy: [{ searchVolume: { sort: 'desc', nulls: 'last' } }], take: 40, select: { keyword: true, country: true, searchVolume: true, difficulty: true, intent: true, serpPosition: true, cpc: true } }),
        this.searchSummary(tx, appId, 28),
      ]);
      if (!keywords.length && !search) return null;
      return {
        note: 'Real data. keyword_data comes from a Semrush export (monthly Google searches in that country). search_console is Google Search Console for the app website. Prefer these numbers over estimates; cite them.',
        keyword_data: keywords.map((k) => ({ keyword: k.keyword, country: k.country, monthly_searches: k.searchVolume, difficulty: k.difficulty, intent: k.intent || undefined, our_position: k.serpPosition, cpc_usd: k.cpc == null ? undefined : Number(k.cpc) })),
        search_console: search && { window: `${search.from}..${search.to}`, totals: search.totals, top_queries: search.topQueries.slice(0, 25), striking_distance: search.striking.slice(0, 15), top_pages: search.topPages.slice(0, 10) },
      };
    });
  }
}
