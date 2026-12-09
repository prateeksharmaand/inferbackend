import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { lookup } from 'dns/promises';
import { isIP } from 'net';
import { AuditService } from '../../common/audit.service';
import { AppError, notFound } from '../../common/errors';
import { PrismaService } from '../../common/prisma.service';
import { AgentResponse } from '../ai/ai-client';
import { Orchestrator, RunInput } from '../ai/orchestrator.service';
import { NotificationsService } from '../notifications/notifications.service';
import { cleanKeyword } from './keyword-import';
import { PageContent, SiteInfo, TEMPLATE_PATH, pageUrl, renderIndex, renderPage, renderSitemap, slugify, usableTemplate } from './seo-render';
import { SeoService } from './seo.service';

interface QueryStat { query: string; clicks: number; impressions: number; position: number | null }
export interface PageImpact {
  clicks: number; impressions: number; position: number | null; queries: number; firstSeen: Date;
  clicks7: number; impressions7: number; position7: number | null; clicksPrev7: number; impressionsPrev7: number; positionPrev7: number | null;
  weekly: { week: Date; clicks: number; impressions: number; position: number | null }[];
  topQueries: QueryStat[];
  /** The page's target keyword: its position in its first week on Google, over the last 7 days and at best. */
  keyword: (QueryStat & { firstPosition: number | null; currentPosition: number | null; bestPosition: number | null }) | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PREFIX = /^\/[a-z0-9-]+(\/[a-z0-9-]+)*$/;
const STATUSES = ['DRAFT', 'PUBLISHED', 'NEEDS_REVIEW', 'ARCHIVED'] as const;
export type PageStatus = (typeof STATUSES)[number];

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const arr = <T = unknown>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

/** Website URL as https origin (+ optional base path), without trailing slash. */
export function normalizeWebsite(raw: string): string {
  const v = (raw ?? '').trim();
  if (!v) return '';
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`); } catch { throw new AppError('Website must be a URL like https://example.com', 400, 'invalid_website'); }
  if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash || isIP(u.hostname) || !u.hostname.includes('.')) throw new AppError('Website must be a public https URL like https://example.com', 400, 'invalid_website');
  return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
}

/** Private, loopback, link-local and other non-public addresses (the setup check must not reach internal services). */
function privateAddress(ip: string): boolean {
  if (ip.includes(':')) return /^(::1?$|f[cd]|fe[89ab]|::ffff:(10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01]))\.)/i.test(ip);
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

/**
 * AI-written website pages for an app's content gaps, fully automated:
 *  - weekly (workflow `seo_content`) the top gaps without a page get one written by the `seo_content` agent;
 *  - pages publish automatically unless the agent flags facts it could not confirm (→ NEEDS_REVIEW, owner notified);
 *  - published pages are served at <website><prefix>/<slug> through the website forwarding that path to AppGrowth,
 *    with an index and a sitemap, so Search Console measures them and their keywords leave the gap list.
 */
@Injectable()
export class SeoPagesService implements OnModuleInit {
  private log = new Logger('SeoPages');
  constructor(private prisma: PrismaService, private orch: Orchestrator, private seo: SeoService, private notify: NotificationsService, private audit: AuditService) {}

  onModuleInit() { this.orch.registerPersister('seo_content', (o, e, i, r) => this.persist(o, e, i, r)); }

  // ── Settings ──
  async settings(orgId: string, userId: string, appId: string) {
    const a = await this.prisma.tenant(orgId, userId, (tx) => tx.application.findFirst({ where: { id: appId, organizationId: orgId, deletedAt: null }, select: { id: true, websiteUrl: true, seoPathPrefix: true, seoAutoWrite: true, seoAutoPublish: true, seoPagesPerWeek: true } }));
    if (!a) throw notFound('Application');
    return { ...a, appId: a.id, pagesBase: a.websiteUrl ? `${a.websiteUrl}${a.seoPathPrefix}` : null, sourceBase: `${process.env.PUBLIC_URL ?? ''}/api/v1/sites/${a.id}` };
  }

  async updateSettings(orgId: string, userId: string, appId: string, dto: { websiteUrl?: string; pathPrefix?: string; autoWrite?: boolean; autoPublish?: boolean; pagesPerWeek?: number }) {
    const data: Prisma.ApplicationUpdateInput = {};
    if (dto.websiteUrl !== undefined) data.websiteUrl = normalizeWebsite(dto.websiteUrl);
    if (dto.pathPrefix !== undefined) {
      const p = `/${dto.pathPrefix.trim().toLowerCase().replace(/^\/+|\/+$/g, '')}`;
      if (!PREFIX.test(p) || p.length > 40) throw new AppError('Path must look like /guides or /blog', 400, 'invalid_prefix');
      data.seoPathPrefix = p;
    }
    if (dto.autoWrite !== undefined) data.seoAutoWrite = dto.autoWrite;
    if (dto.autoPublish !== undefined) data.seoAutoPublish = dto.autoPublish;
    if (dto.pagesPerWeek !== undefined) data.seoPagesPerWeek = dto.pagesPerWeek;
    await this.prisma.tenant(orgId, userId, async (tx) => {
      const r = await tx.application.updateMany({ where: { id: appId, organizationId: orgId, deletedAt: null }, data: data as Prisma.ApplicationUpdateManyMutationInput });
      if (!r.count) throw notFound('Application');
      await this.audit.record({ organizationId: orgId, actorUserId: userId, actor: `user:${userId}`, action: 'seo.settings_updated', entityType: 'application', entityId: appId, after: data as Prisma.InputJsonValue }, tx);
    });
    return this.settings(orgId, userId, appId);
  }

  /** Fetches <website><prefix>/ and checks it is served by AppGrowth for this app (public https hosts only). */
  async checkSite(orgId: string, userId: string, appId: string) {
    const s = await this.settings(orgId, userId, appId);
    if (!s.pagesBase) return { ok: false, detail: 'Add the website URL first.' };
    const url = new URL(`${s.pagesBase}/`);
    try {
      const addrs = await lookup(url.hostname, { all: true });
      if (!addrs.length || addrs.some((a) => privateAddress(a.address))) return { ok: false, url: url.href, detail: 'The website does not resolve to a public address.' };
      const r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(10_000), headers: { 'User-Agent': 'AppGrowth-SiteCheck/1.0' } });
      const html = r.ok ? (await r.text()).slice(0, 200_000) : '';
      const design = (await this.template(s.websiteUrl, true)) ? ' They use your website’s design.' : ` Add ${TEMPLATE_PATH} to your website to give them its design.`;
      if (html.includes(`data-appgrowth-site="${appId}"`)) return { ok: true, url: url.href, detail: `Pages are live on your website.${design}` };
      return { ok: false, url: url.href, detail: r.ok ? `${url.href} loads, but it is not forwarding to AppGrowth yet. Add the forwarding rule shown below.` : `${url.href} returned HTTP ${r.status}. Add the forwarding rule shown below.` };
    } catch (e) {
      return { ok: false, url: url.href, detail: `Could not reach ${url.href}: ${(e as Error).message.slice(0, 120)}` };
    }
  }

  // ── Writing ──
  /** Queues the writer for one keyword. A second request while one is running returns the running one. */
  async write(orgId: string, appId: string, rawKeyword: string, meta: { trigger: 'manual' | 'schedule' | 'workflow'; requestedById?: string; workflowExecutionId?: string }) {
    const keyword = cleanKeyword(rawKeyword);
    if (!keyword) throw new AppError('Keyword is required', 400, 'keyword_required');
    const app = await this.prisma.application.findFirst({ where: { id: appId, organizationId: orgId, deletedAt: null }, select: { id: true, websiteUrl: true, seoPathPrefix: true } });
    if (!app) throw notFound('Application');
    const running = await this.prisma.aiAgentExecution.findFirst({ where: { organizationId: orgId, applicationId: appId, agentKey: 'seo_content', status: { in: ['QUEUED', 'RUNNING'] }, input: { path: ['params', 'keyword'], equals: keyword } }, select: { id: true } });
    if (running) return { executionId: running.id, keyword, alreadyRunning: true };
    const existing = await this.prisma.seoPage.findMany({ where: { applicationId: appId, status: { not: 'ARCHIVED' } }, select: { title: true, slug: true, keyword: true }, take: 100 });
    const exec = await this.orch.enqueue(orgId, 'seo_content', { applicationId: appId, params: { keyword, website_url: app.websiteUrl || null, existing_pages: existing.filter((p) => p.keyword !== keyword) } }, meta);
    return { executionId: (exec as { id: string }).id, keyword, alreadyRunning: false };
  }

  /** Persister for the seo_content agent: validates the structured output and stores/publishes the page. */
  private async persist(orgId: string, executionId: string, input: RunInput, r: AgentResponse) {
    const appId = input.applicationId; const keyword = cleanKeyword(String(input.params?.keyword ?? ''));
    if (!appId || !keyword) return;
    const o = r.output;
    const content: PageContent = {
      intro: str(o.intro, 1500),
      sections: arr<Record<string, unknown>>(o.sections).slice(0, 10).map((x) => ({ heading: str(x.heading, 150), paragraphs: arr(x.paragraphs).map((p) => str(p, 2500)).filter(Boolean).slice(0, 12), bullets: arr(x.bullets).map((b) => str(b, 400)).filter(Boolean).slice(0, 15) })).filter((x) => x.heading && x.paragraphs.length),
      faq: arr<Record<string, unknown>>(o.faq).slice(0, 8).map((f) => ({ question: str(f.question, 250), answer: str(f.answer, 1500) })).filter((f) => f.question && f.answer),
      cta: str(o.cta, 400),
    };
    const title = str(o.title, 70); const h1 = str(o.h1, 120) || title; const metaDescription = str(o.meta_description, 170);
    const words = [content.intro, ...content.sections.flatMap((s) => [...s.paragraphs, ...s.bullets])].join(' ').split(/\s+/).length;
    const notes = arr(o.review_notes).map((n) => str(n, 300)).filter(Boolean).slice(0, 10);
    if (!title || content.sections.length < 2 || words < 300) notes.unshift(`The draft is too thin to publish (${words} words, ${content.sections.length} sections).`);
    const confidence = typeof o.confidence === 'number' ? o.confidence : 0;
    if (o.needs_fact_check === true && !notes.length) notes.push('The writer flagged facts it could not confirm from its sources.');
    if (confidence < 0.6) notes.push(`The writer's confidence is low (${Math.round(confidence * 100)}%).`);
    // Publish automatically only when nothing above asks for a human look.
    const needsReview = notes.length > 0 && (o.needs_fact_check === true || confidence < 0.6 || words < 300 || !title || content.sections.length < 2);
    const sources = [...arr<Record<string, unknown>>(o.sources).map((s) => ({ claim: str(s.claim, 300), url: str(s.source_url, 500) })).filter((s) => /^https?:\/\//.test(s.url)), ...r.sources.map((s) => ({ claim: s.title, url: s.url }))].slice(0, 30);

    const saved = await this.prisma.tenant(orgId, null, async (tx) => {
      const app = await tx.application.findUniqueOrThrow({ where: { id: appId }, select: { name: true, websiteUrl: true, seoPathPrefix: true, seoAutoPublish: true } });
      const prev = await tx.seoPage.findUnique({ where: { applicationId_keyword: { applicationId: appId, keyword } } });
      // Keep a published URL stable on rewrite; otherwise take the model's slug, made unique.
      let slug = prev?.status === 'PUBLISHED' ? prev.slug : slugify(str(o.slug, 120) || keyword);
      if (!prev || prev.slug !== slug) {
        const base = slug;
        for (let i = 2; await tx.seoPage.findFirst({ where: { applicationId: appId, slug, NOT: { keyword } }, select: { id: true } }); i++) slug = `${base}-${i}`;
      }
      const status: PageStatus = needsReview ? 'NEEDS_REVIEW' : app.seoAutoPublish && app.websiteUrl ? 'PUBLISHED' : 'DRAFT';
      const data = { slug, title, h1, metaDescription, content: content as unknown as Prisma.InputJsonValue, sources: sources as Prisma.InputJsonValue, reviewNotes: notes, status, executionId, publishedAt: status === 'PUBLISHED' ? prev?.publishedAt ?? new Date() : prev?.publishedAt ?? null };
      const page = await tx.seoPage.upsert({ where: { applicationId_keyword: { applicationId: appId, keyword } }, create: { organizationId: orgId, applicationId: appId, keyword, ...data }, update: data });
      return { page, app };
    });
    const { page, app } = saved;
    const link = `/insights?app=${appId}&tab=seo`;
    if (page.status === 'PUBLISHED') await this.notify.notifyOrg(orgId, { kind: 'ai_ready', title: `New page live: ${page.title}`, body: `${app.name}: ${pageUrl({ websiteUrl: app.websiteUrl, prefix: app.seoPathPrefix }, page.slug)}`, link, dedupeKey: `seo-page:${page.id}:${executionId}`, permission: 'apps.read' });
    else if (page.status === 'NEEDS_REVIEW') await this.notify.notifyOrg(orgId, { kind: 'approval_needed', title: `Check a page before it goes live: ${page.title || keyword}`, body: notes.slice(0, 3).join(' · ') || 'The writer could not confirm some facts.', link, dedupeKey: `seo-review:${page.id}:${executionId}`, permission: 'apps.write' });
    return { seoPageId: page.id, status: page.status, words };
  }

  /** Weekly: for every app with a website and auto-write on, write pages for the top gaps that have none yet. */
  async autoWrite(orgId: string, workflowExecutionId?: string) {
    const apps = await this.prisma.application.findMany({ where: { organizationId: orgId, deletedAt: null, status: 'active', seoAutoWrite: true, seoPagesPerWeek: { gt: 0 }, websiteUrl: { not: '' } }, select: { id: true, name: true, seoPagesPerWeek: true } });
    const out: Record<string, unknown> = {};
    for (const a of apps) {
      try {
        const { gaps, totalKeywords } = await this.prisma.tenant(orgId, null, async (tx) => this.seo.gapsFor(tx, a.id, (await tx.searchQueryDaily.count({ where: { applicationId: a.id }, take: 1 })) > 0));
        if (!totalKeywords) {
          // No keywords yet: research first (at most weekly); pages follow next week.
          const recent = await this.prisma.aiAgentExecution.count({ where: { organizationId: orgId, applicationId: a.id, agentKey: 'market_research', createdAt: { gte: new Date(Date.now() - 6 * 86_400_000) } } });
          if (!recent) await this.orch.enqueue(orgId, 'market_research', { applicationId: a.id }, { trigger: 'workflow', workflowExecutionId });
          out[a.name] = { research: recent ? 'recent' : 'queued' };
          continue;
        }
        const done = new Set((await this.prisma.seoPage.findMany({ where: { applicationId: a.id }, select: { keyword: true } })).map((p) => p.keyword));
        const pick = gaps.filter((g) => !done.has(g.keyword)).slice(0, a.seoPagesPerWeek);
        for (const g of pick) await this.write(orgId, a.id, g.keyword, { trigger: 'workflow', workflowExecutionId });
        out[a.name] = { writing: pick.map((g) => g.keyword) };
      } catch (e) {
        out[a.name] = { error: (e as Error).message.slice(0, 200) };
        this.log.warn(`autoWrite ${a.id}: ${(e as Error).message}`);
      }
    }
    return { apps: apps.length, ...out };
  }

  // ── Manage ──
  async list(orgId: string, userId: string, appId: string) {
    return this.prisma.tenant(orgId, userId, async (tx) => {
      const app = await tx.application.findFirst({ where: { id: appId, organizationId: orgId, deletedAt: null }, select: { websiteUrl: true, seoPathPrefix: true } });
      if (!app) throw notFound('Application');
      const [pages, running] = await Promise.all([
        tx.seoPage.findMany({ where: { applicationId: appId }, orderBy: { updatedAt: 'desc' }, select: { id: true, keyword: true, slug: true, title: true, metaDescription: true, status: true, reviewNotes: true, publishedAt: true, updatedAt: true, createdAt: true } }),
        tx.aiAgentExecution.findMany({ where: { applicationId: appId, agentKey: 'seo_content', status: { in: ['QUEUED', 'RUNNING'] } }, select: { id: true, input: true, status: true, createdAt: true } }),
      ]);
      const rows = pages.map((p) => ({ ...p, liveUrl: p.status === 'PUBLISHED' && app.websiteUrl ? pageUrl({ websiteUrl: app.websiteUrl, prefix: app.seoPathPrefix }, p.slug) : null }));
      const impact = await this.impact(tx, appId, rows.filter((r) => r.liveUrl).map((r) => ({ url: r.liveUrl!, keyword: r.keyword })));
      return {
        pages: rows.map((r) => ({ ...r, impact: r.liveUrl ? impact.byUrl.get(r.liveUrl.replace(/\/+$/, '')) ?? null : null })),
        searchDataThrough: impact.through,
        writing: running.map((e) => ({ id: e.id, status: e.status, keyword: String(((e.input as { params?: { keyword?: string } }).params ?? {}).keyword ?? ''), createdAt: e.createdAt })),
      };
    });
  }

  /**
   * Search Console results per published page (matched on its URL, with or without a trailing slash): totals,
   * the last 7 days against the 7 before (counted back from the newest day Google has reported), weekly series,
   * top queries and the target keyword's own ranking. Positions are impression-weighted; lower is better.
   */
  private async impact(tx: Prisma.TransactionClient, appId: string, pages: { url: string; keyword: string }[]) {
    const byUrl = new Map<string, PageImpact>();
    const [last] = await tx.$queryRaw<{ d: Date | null }[]>`SELECT max(date) AS d FROM search_query_daily WHERE "applicationId" = ${appId}::uuid`;
    const through = last?.d ?? null;
    if (!pages.length || !through) return { byUrl, through };
    const urls = pages.map((p) => p.url.replace(/\/+$/, ''));
    const kw = new Map(pages.map((p) => [p.url.replace(/\/+$/, ''), p.keyword.toLowerCase()]));
    const pos = (c: string) => Prisma.raw(`ROUND(SUM(position * impressions) FILTER (WHERE ${c}) / NULLIF(SUM(impressions) FILTER (WHERE ${c}), 0), 1)::float8`);
    const sum = (col: string, c: string) => Prisma.raw(`COALESCE(SUM(${col}) FILTER (WHERE ${c}), 0)::int`);
    const now = `date > '${through.toISOString().slice(0, 10)}'::date - 7`;
    const prev = `date <= '${through.toISOString().slice(0, 10)}'::date - 7 AND date > '${through.toISOString().slice(0, 10)}'::date - 14`;
    const base = Prisma.sql`FROM search_query_daily WHERE "applicationId" = ${appId}::uuid AND rtrim(page, '/') = ANY(${urls}::text[])`;
    const [totals, weekly, queries] = await Promise.all([
      tx.$queryRaw<{ url: string; clicks: number; impressions: number; position: number | null; queries: number; first: Date; clicks7: number; impressions7: number; position7: number | null; clicksPrev7: number; impressionsPrev7: number; positionPrev7: number | null }[]>`
        SELECT rtrim(page, '/') AS url, ${sum('clicks', 'true')} AS clicks, ${sum('impressions', 'true')} AS impressions, ${pos('true')} AS position, COUNT(DISTINCT lower(query))::int AS queries, min(date) AS first,
          ${sum('clicks', now)} AS clicks7, ${sum('impressions', now)} AS impressions7, ${pos(now)} AS position7,
          ${sum('clicks', prev)} AS "clicksPrev7", ${sum('impressions', prev)} AS "impressionsPrev7", ${pos(prev)} AS "positionPrev7"
        ${base} GROUP BY 1`,
      tx.$queryRaw<{ url: string; week: Date; clicks: number; impressions: number; position: number | null }[]>`
        SELECT rtrim(page, '/') AS url, date_trunc('week', date)::date AS week, ${sum('clicks', 'true')} AS clicks, ${sum('impressions', 'true')} AS impressions, ${pos('true')} AS position
        ${base} GROUP BY 1, 2 ORDER BY 2`,
      tx.$queryRaw<{ url: string; query: string; clicks: number; impressions: number; position: number | null; first: number | null; now: number | null; best: number | null }[]>`
        WITH r AS (SELECT rtrim(page, '/') AS url, lower(query) AS query, date, clicks, impressions, position ${base}),
             f AS (SELECT url, query, min(date) AS start FROM r GROUP BY 1, 2)
        SELECT url, query, clicks, impressions, position, first, now, best FROM (
          SELECT url, query, ${sum('clicks', 'true')} AS clicks, ${sum('impressions', 'true')} AS impressions, ${pos('true')} AS position,
            ${pos('date < start + 7')} AS first, ${pos(now)} AS now, MIN(position)::float8 AS best,
            row_number() OVER (PARTITION BY url ORDER BY SUM(impressions) DESC) AS rank
          FROM r JOIN f USING (url, query) GROUP BY url, query, start) q
        WHERE rank <= 5 OR query = ANY(${[...new Set(kw.values())]}::text[])`,
    ]);
    for (const t of totals) byUrl.set(t.url, { ...t, firstSeen: t.first, weekly: [], topQueries: [], keyword: null });
    for (const w of weekly) byUrl.get(w.url)?.weekly.push({ week: w.week, clicks: w.clicks, impressions: w.impressions, position: w.position });
    for (const q of queries) {
      const i = byUrl.get(q.url); if (!i) continue;
      const row = { query: q.query, clicks: q.clicks, impressions: q.impressions, position: q.position };
      if (q.query === kw.get(q.url)) i.keyword = { ...row, firstPosition: q.first, currentPosition: q.now, bestPosition: q.best };
      if (i.topQueries.length < 5 && q.query !== kw.get(q.url)) i.topQueries.push(row);
    }
    for (const i of byUrl.values()) i.topQueries.sort((a, b) => b.impressions - a.impressions);
    return { byUrl, through };
  }

  async setStatus(orgId: string, userId: string, appId: string, id: string, status: PageStatus) {
    if (!STATUSES.includes(status)) throw new AppError('Invalid status', 400, 'invalid_status');
    return this.prisma.tenant(orgId, userId, async (tx) => {
      const p = await tx.seoPage.findFirst({ where: { id, applicationId: appId, organizationId: orgId } });
      if (!p) throw notFound('Page');
      if (status === 'PUBLISHED') {
        const app = await tx.application.findUniqueOrThrow({ where: { id: appId }, select: { websiteUrl: true } });
        if (!app.websiteUrl) throw new AppError('Add the app website first, so the page has an address.', 400, 'website_required');
      }
      const u = await tx.seoPage.update({ where: { id }, data: { status, publishedAt: status === 'PUBLISHED' ? p.publishedAt ?? new Date() : p.publishedAt } });
      await this.audit.record({ organizationId: orgId, actorUserId: userId, actor: `user:${userId}`, action: 'seo.page_status', entityType: 'seo_page', entityId: id, before: { status: p.status }, after: { status } }, tx);
      return { id: u.id, status: u.status };
    });
  }

  async remove(orgId: string, userId: string, appId: string, id: string) {
    await this.prisma.tenant(orgId, userId, async (tx) => {
      const r = await tx.seoPage.deleteMany({ where: { id, applicationId: appId, organizationId: orgId } });
      if (!r.count) throw notFound('Page');
      await this.audit.record({ organizationId: orgId, actorUserId: userId, actor: `user:${userId}`, action: 'seo.page_deleted', entityType: 'seo_page', entityId: id }, tx);
    });
  }

  /** Authenticated preview of any page (drafts included). */
  async preview(orgId: string, userId: string, appId: string, id: string) {
    const p = await this.prisma.tenant(orgId, userId, (tx) => tx.seoPage.findFirst({ where: { id, applicationId: appId, organizationId: orgId } }));
    if (!p) throw notFound('Page');
    const site = await this.site(appId);
    const template = await this.template(site!.websiteUrl);
    return { html: renderPage(site!, { ...p, content: p.content as unknown as PageContent }, [], { template, base: template ? `${site!.websiteUrl}/` : undefined }), sources: p.sources, reviewNotes: p.reviewNotes };
  }

  // ── Site template (the website's own design) ──
  private templates = new Map<string, { html: string | null; at: number }>();

  /** <website>/appgrowth-template.html, fetched from public https hosts only, cached for 10 minutes (an old copy is kept if a refetch fails). */
  async template(websiteUrl: string, fresh = false): Promise<string | null> {
    if (!/^https:\/\//.test(websiteUrl)) return null;
    const hit = this.templates.get(websiteUrl);
    if (hit && !fresh && Date.now() - hit.at < 10 * 60_000) return hit.html;
    let html: string | null = null;
    try {
      const url = new URL(`${websiteUrl}${TEMPLATE_PATH}`);
      const addrs = await lookup(url.hostname, { all: true });
      if (addrs.length && !addrs.some((a) => privateAddress(a.address))) {
        const r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(5_000), headers: { 'User-Agent': 'AppGrowth-Site/1.0' } });
        const text = r.ok && /text\/html/i.test(r.headers.get('content-type') ?? '') ? (await r.text()).slice(0, 400_000) : '';
        html = usableTemplate(text) ? text : null;
      }
      this.templates.set(websiteUrl, { html, at: Date.now() });
    } catch (e) {
      html = hit?.html ?? null;
      this.templates.set(websiteUrl, { html, at: Date.now() - 8 * 60_000 }); // retry in ~2 minutes
      this.log.warn(`site template ${websiteUrl}: ${(e as Error).message}`);
    }
    return html;
  }

  // ── Public serving (no auth; published pages only) ──
  private async site(appId: string): Promise<SiteInfo | null> {
    if (!UUID.test(appId)) return null;
    const a = await this.prisma.application.findFirst({ where: { id: appId, deletedAt: null }, select: { id: true, name: true, description: true, websiteUrl: true, seoPathPrefix: true, organizationId: true, platforms: { select: { platform: true, storeUrl: true } } } });
    if (!a) return null;
    const kit = await this.prisma.brandKit.findUnique({ where: { organizationId: a.organizationId }, select: { colors: true } });
    const color = arr<string | { hex?: string }>(kit?.colors).map((c) => (typeof c === 'string' ? c : c?.hex ?? '')).find((c) => /^#[0-9a-f]{6}$/i.test(c)) ?? '#4f46e5';
    return { appId: a.id, appName: a.name, description: a.description.split(/(?<=\.)\s/)[0]?.slice(0, 200) ?? '', websiteUrl: a.websiteUrl || '/', prefix: a.seoPathPrefix, color, stores: a.platforms.map((p) => ({ platform: p.platform, url: p.storeUrl })) };
  }

  async publicIndex(appId: string) {
    const site = await this.site(appId);
    if (!site) return null;
    const pages = await this.prisma.seoPage.findMany({ where: { applicationId: appId, status: 'PUBLISHED' }, orderBy: { publishedAt: 'desc' }, select: { slug: true, title: true, metaDescription: true } });
    return renderIndex(site, pages, { template: await this.template(site.websiteUrl) });
  }

  async publicSitemap(appId: string) {
    const site = await this.site(appId);
    if (!site) return null;
    return renderSitemap(site, await this.prisma.seoPage.findMany({ where: { applicationId: appId, status: 'PUBLISHED' }, select: { slug: true, updatedAt: true } }));
  }

  async publicPage(appId: string, slug: string) {
    const site = await this.site(appId);
    if (!site || !/^[a-z0-9-]{1,100}$/.test(slug)) return null;
    const p = await this.prisma.seoPage.findFirst({ where: { applicationId: appId, slug, status: 'PUBLISHED' } });
    if (!p) return null;
    const related = await this.prisma.seoPage.findMany({ where: { applicationId: appId, status: 'PUBLISHED', id: { not: p.id } }, orderBy: { publishedAt: 'desc' }, take: 5, select: { slug: true, title: true } });
    return renderPage(site, { ...p, content: p.content as unknown as PageContent }, related, { template: await this.template(site.websiteUrl) });
  }
}
