import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma.service';
import { AiClient } from '../src/modules/ai/ai-client';
import { Orchestrator } from '../src/modules/ai/orchestrator.service';
import { SeoPagesService } from '../src/modules/seo/seo-pages.service';
import { StoreService } from '../src/modules/store/store.service';
import { closeQueues } from '../src/queues/queues';
import { ServicesModule } from '../src/services.module';
import { fakeStore, signUp, uniq } from './helpers';

const para = (n: number) => Array.from({ length: n }, (_, i) => `Sentence ${i} about remembering a loved one with care and practical steps.`).join(' ');
let nextPage: Record<string, unknown> = {};
const contexts: Record<string, unknown>[] = [];
const fakeAi = {
  runAgent: async (key: string, _sel: unknown, context: Record<string, unknown>) => {
    contexts.push(context);
    const output = key === 'seo_content' ? nextPage : { summary: 's', markets: [], competitors: [], audiences: [], keywords: [], opportunities: [], strategies: [], evidence: [], confidence: 0.5 };
    return { output, usage: { input_tokens: 10, output_tokens: 10 }, cost_micros: 0, sources: [{ url: 'https://example.org/source', title: 'Example source' }], provider: 'fake', model: 'f', grounded: true, warnings: [], duration_ms: 1 };
  },
  media: async () => { throw new Error('n/a'); }, check: async () => ({ ok: true }), health: async () => true,
};
const page = (over: Record<string, unknown> = {}) => ({
  title: 'Shraddh Calendar 2026: Dates & Guide', meta_description: 'All the Pitru Paksha dates for 2026 <and> how to prepare.', slug: 'Shraddh Calendar 2026!', h1: 'Shraddh calendar 2026',
  intro: 'Pitru Paksha is a fortnight for remembering ancestors. <script>alert(1)</script>',
  sections: [{ heading: 'What is Shraddh', paragraphs: [para(12)], bullets: ['Offer tarpan', 'Feed Brahmins'] }, { heading: 'How to prepare', paragraphs: [para(12)], bullets: [] }, { heading: 'Remembering together', paragraphs: [para(10)], bullets: [] }],
  faq: [{ question: 'When does Pitru Paksha start?', answer: 'Check with your family priest for your city.' }], cta: 'Keep their memories close with BeyondLife.',
  sources: [{ claim: 'Dates', source_url: 'https://example.org/panchang' }], needs_fact_check: false, review_notes: [], confidence: 0.85, ...over,
});

describe('SEO pages: automatic writing, publishing and public serving', () => {
  let app: INestApplication; let prisma: PrismaService; let orch: Orchestrator; let pages: SeoPagesService;
  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule, ServicesModule] }).overrideProvider(StoreService).useValue(fakeStore).overrideProvider(AiClient).useValue(fakeAi).compile();
    app = mod.createNestApplication({ bodyParser: false }); configureApp(app); await app.init();
    prisma = app.get(PrismaService); orch = app.get(Orchestrator); pages = app.get(SeoPagesService);
    await prisma.aiProvider.update({ where: { key: 'gemini' }, data: { enabled: true, isDefault: true } });
    await prisma.aiAgentDefinition.upsert({ where: { key: 'seo_content' }, create: { key: 'seo_content', name: 'SEO Page Writer', description: 'd', tools: ['app.get_profile', 'store.get_listing', 'research.web_search'] }, update: {} });
  });
  afterAll(async () => { await closeQueues(); await app?.close(); });

  async function setup() {
    const a = await signUp(app, 'Beyond');
    const r = await a.as('post', '/api/v1/apps').send({ name: 'BeyondLife', android: { packageName: `com.example.bl${uniq()}` }, runOnboarding: false }).expect(201);
    return { a, appId: r.body.id as string };
  }
  const run = async (orgId: string, executionId: string) => orch.execute(executionId);

  it('saves website settings, writes a page, auto-publishes it and serves it on the public path', async () => {
    const { a, appId } = await setup();
    await a.as('patch', `/api/v1/apps/${appId}/seo/settings`).send({ websiteUrl: 'http://10.0.0.1' }).expect(400);
    await a.as('patch', `/api/v1/apps/${appId}/seo/settings`).send({ pathPrefix: '/bad path' }).expect(400);
    const s = await a.as('patch', `/api/v1/apps/${appId}/seo/settings`).send({ websiteUrl: 'beyondlife.family/', pathPrefix: 'guides/' }).expect(200);
    expect(s.body).toMatchObject({ websiteUrl: 'https://beyondlife.family', seoPathPrefix: '/guides', seoAutoPublish: true, seoAutoWrite: true, pagesBase: 'https://beyondlife.family/guides' });

    nextPage = page();
    const w = await a.as('post', `/api/v1/apps/${appId}/seo/pages`).send({ keyword: 'Shraddh Calendar 2026' }).expect(202);
    const again = await a.as('post', `/api/v1/apps/${appId}/seo/pages`).send({ keyword: 'shraddh calendar 2026' }).expect(202);
    expect(again.body).toMatchObject({ alreadyRunning: true, executionId: w.body.executionId });
    expect((await run(a.orgId, w.body.executionId)).status).toBe('SUCCEEDED');
    expect((contexts.at(-1)!.request as { keyword: string }).keyword).toBe('shraddh calendar 2026');

    const list = await a.as('get', `/api/v1/apps/${appId}/seo/pages`).expect(200);
    expect(list.body.pages).toHaveLength(1);
    expect(list.body.pages[0]).toMatchObject({ keyword: 'shraddh calendar 2026', slug: 'shraddh-calendar-2026', status: 'PUBLISHED', liveUrl: 'https://beyondlife.family/guides/shraddh-calendar-2026' });
    expect(list.body.pages[0].impact).toBeNull(); // no Search Console data yet

    // Google starts reporting the page: the target keyword climbs from #20 in its first week to #8.
    const url = 'https://beyondlife.family/guides/shraddh-calendar-2026';
    const row = (date: string, query: string, page: string, clicks: number, impressions: number, position: number) => ({ organizationId: a.orgId, applicationId: appId, date: new Date(date), query, page, country: 'ind', clicks, impressions, position });
    await prisma.searchQueryDaily.createMany({ data: [
      row('2026-12-01', 'Shraddh Calendar 2026', url, 0, 10, 20),
      row('2026-12-10', 'pitru paksha 2026 dates', `${url}/`, 1, 20, 5),
      row('2026-12-15', 'shraddh calendar 2026', url, 3, 30, 8),
      row('2026-12-20', 'other', 'https://beyondlife.family/', 9, 100, 2),
    ] });
    const withData = await a.as('get', `/api/v1/apps/${appId}/seo/pages`).expect(200);
    expect(withData.body.searchDataThrough).toMatch(/^2026-12-20/);
    const im = withData.body.pages[0].impact;
    expect(im).toMatchObject({ clicks: 4, impressions: 60, position: 9, queries: 2, impressions7: 30, position7: 8, impressionsPrev7: 20, positionPrev7: 5 });
    expect(im.keyword).toMatchObject({ query: 'shraddh calendar 2026', impressions: 40, position: 11, firstPosition: 20, currentPosition: 8, bestPosition: 8 });
    expect(im.topQueries).toEqual([{ query: 'pitru paksha 2026 dates', clicks: 1, impressions: 20, position: 5 }]);
    expect(im.weekly.map((w: { week: string; impressions: number }) => [w.week.slice(0, 10), w.impressions])).toEqual([['2026-11-30', 10], ['2026-12-07', 20], ['2026-12-14', 30]]);
    await prisma.searchQueryDaily.deleteMany({ where: { applicationId: appId } });

    const html = await request(app.getHttpServer()).get(`/api/v1/sites/${appId}/shraddh-calendar-2026`).expect(200);
    expect(html.headers['content-type']).toMatch(/text\/html/);
    expect(html.text).toContain('<link rel="canonical" href="https://beyondlife.family/guides/shraddh-calendar-2026">');
    expect(html.text).toContain(`data-appgrowth-site="${appId}"`);
    expect(html.text).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html.text).not.toContain('<script>alert(1)');
    expect(html.text).toContain('"@type":"FAQPage"');
    const index = await request(app.getHttpServer()).get(`/api/v1/sites/${appId}`).expect(200);
    expect(index.text).toContain('https://beyondlife.family/guides/shraddh-calendar-2026');
    const map = await request(app.getHttpServer()).get(`/api/v1/sites/${appId}/sitemap.xml`).expect(200);
    expect(map.text).toContain('<loc>https://beyondlife.family/guides/shraddh-calendar-2026</loc>');

    // Rewriting a live page keeps its URL.
    nextPage = page({ slug: 'a-new-slug' });
    const w2 = await a.as('post', `/api/v1/apps/${appId}/seo/pages`).send({ keyword: 'shraddh calendar 2026' }).expect(202);
    await run(a.orgId, w2.body.executionId);
    expect((await prisma.seoPage.findFirstOrThrow({ where: { applicationId: appId } })).slug).toBe('shraddh-calendar-2026');

    // Unpublish: gone from the public site.
    const id = list.body.pages[0].id;
    await a.as('patch', `/api/v1/apps/${appId}/seo/pages/${id}`).send({ status: 'DRAFT' }).expect(200);
    await request(app.getHttpServer()).get(`/api/v1/sites/${appId}/shraddh-calendar-2026`).expect(404);
    const prev = await a.as('get', `/api/v1/apps/${appId}/seo/pages/${id}/preview`).expect(200);
    expect(prev.body.html).toContain('Shraddh calendar 2026');

    // Other organizations can't see or change it; unknown apps 404 publicly.
    const other = await signUp(app, 'Other');
    await other.as('get', `/api/v1/apps/${appId}/seo/pages`).expect(404);
    await other.as('patch', `/api/v1/apps/${appId}/seo/pages/${id}`).send({ status: 'PUBLISHED' }).expect(404);
    await request(app.getHttpServer()).get('/api/v1/sites/not-a-uuid').expect(404);
  });

  it('holds pages the writer flags for a fact check, and notifies', async () => {
    const { a, appId } = await setup();
    await a.as('patch', `/api/v1/apps/${appId}/seo/settings`).send({ websiteUrl: 'https://beyondlife.family' }).expect(200);
    nextPage = page({ needs_fact_check: true, review_notes: ['Confirm the 2026 Pitru Paksha start date'] });
    const w = await a.as('post', `/api/v1/apps/${appId}/seo/pages`).send({ keyword: 'pitru paksha 2026' }).expect(202);
    await run(a.orgId, w.body.executionId);
    const p = await prisma.seoPage.findFirstOrThrow({ where: { applicationId: appId } });
    expect(p).toMatchObject({ status: 'NEEDS_REVIEW', reviewNotes: ['Confirm the 2026 Pitru Paksha start date'] });
    await request(app.getHttpServer()).get(`/api/v1/sites/${appId}/${p.slug}`).expect(404);
    expect(await prisma.notification.count({ where: { organizationId: a.orgId, kind: 'approval_needed' } })).toBeGreaterThan(0);

    // A thin page never publishes by itself either.
    nextPage = page({ sections: [{ heading: 'x', paragraphs: ['too short'], bullets: [] }] });
    const w2 = await a.as('post', `/api/v1/apps/${appId}/seo/pages`).send({ keyword: 'barsi reminder app' }).expect(202);
    await run(a.orgId, w2.body.executionId);
    expect((await prisma.seoPage.findFirstOrThrow({ where: { applicationId: appId, keyword: 'barsi reminder app' } })).status).toBe('NEEDS_REVIEW');

    // Publishing after review works.
    await a.as('patch', `/api/v1/apps/${appId}/seo/pages/${p.id}`).send({ status: 'PUBLISHED' }).expect(200);
    await request(app.getHttpServer()).get(`/api/v1/sites/${appId}/${p.slug}`).expect(200);
  });

  it('weekly run: researches apps without keywords, then writes pages for the top gaps of apps with a website', async () => {
    const { a, appId } = await setup();
    const none = await pages.autoWrite(a.orgId);
    expect(none.apps).toBe(0); // no website yet
    await a.as('patch', `/api/v1/apps/${appId}/seo/settings`).send({ websiteUrl: 'https://beyondlife.family', pagesPerWeek: 2 }).expect(200);

    const r1 = await pages.autoWrite(a.orgId);
    expect(r1).toMatchObject({ apps: 1, BeyondLife: { research: 'queued' } });

    await prisma.keywordResearch.createMany({ data: [
      { organizationId: a.orgId, applicationId: appId, country: 'IN', keyword: 'shraddh calendar 2026', relevance: 0.9, estimatedPopularity: 'high', source: 'ai_grounded' },
      { organizationId: a.orgId, applicationId: appId, country: 'IN', keyword: 'barsi reminder app', relevance: 0.8, estimatedPopularity: 'medium', source: 'ai_grounded' },
      { organizationId: a.orgId, applicationId: appId, country: 'IN', keyword: 'grief journal', relevance: 0.5, estimatedPopularity: 'low', source: 'ai_grounded' },
    ] });
    const r2 = await pages.autoWrite(a.orgId);
    expect(r2).toMatchObject({ apps: 1, BeyondLife: { writing: ['shraddh calendar 2026', 'barsi reminder app'] } });
    nextPage = page();
    for (const e of await prisma.aiAgentExecution.findMany({ where: { applicationId: appId, agentKey: 'seo_content', status: 'QUEUED' } })) await run(a.orgId, e.id);
    expect(await prisma.seoPage.count({ where: { applicationId: appId, status: 'PUBLISHED' } })).toBe(2);
    const r3 = await pages.autoWrite(a.orgId);
    expect(r3).toMatchObject({ BeyondLife: { writing: ['grief journal'] } });

    const seo = await a.as('get', `/api/v1/apps/${appId}/seo`).expect(200);
    expect(seo.body.gaps.find((g: { keyword: string }) => g.keyword === 'barsi reminder app').page).toMatchObject({ status: 'PUBLISHED', liveUrl: expect.stringMatching(/^https:\/\/beyondlife\.family\/guides\/[a-z0-9-]+$/) });
  });

  it('setup check refuses sites that resolve to private addresses', async () => {
    const { a, appId } = await setup();
    await a.as('patch', `/api/v1/apps/${appId}/seo/settings`).send({ websiteUrl: 'https://localhost.localdomain.test' }).expect(200);
    const c = await a.as('get', `/api/v1/apps/${appId}/seo/site-check`).expect(200);
    expect(c.body.ok).toBe(false);
  });
});
