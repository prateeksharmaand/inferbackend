import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/common/prisma.service';
import { AttributionService } from '../src/modules/attribution/attribution.service';
import { SeoService } from '../src/modules/seo/seo.service';
import { closeQueues } from '../src/queues/queues';
import { makeApp, signUp, uniq } from './helpers';

const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

describe('SEO: Semrush keyword import and Search Console', () => {
  let app: INestApplication; let prisma: PrismaService;
  beforeAll(async () => { ({ app, prisma } = await makeApp()); });
  afterAll(async () => { jest.restoreAllMocks(); await closeQueues(); await app?.close(); });

  async function setup() {
    const a = await signUp(app, 'Beyond');
    const r = await a.as('post', '/api/v1/apps').send({ name: 'BeyondLife', android: { packageName: `com.example.bl${uniq()}` }, runOnboarding: false }).expect(201);
    return { a, appId: r.body.id as string };
  }

  it('imports a Semrush export, keeps vendor numbers on a later plain-list import, and shows them in insights', async () => {
    const { a, appId } = await setup();
    const csv = 'Keyword,Intent,Volume,Keyword Difficulty,CPC (USD)\ngrief support app,Informational,"1,300",34,0.42\nvoice of loved one ai,Commercial,880,52,0.10\n';
    const r1 = await a.as('post', `/api/v1/apps/${appId}/seo/keywords/import`).send({ text: csv, country: 'in' }).expect(200);
    expect(r1.body).toMatchObject({ imported: 2, created: 2, updated: 0, country: 'IN' });

    const r2 = await a.as('post', `/api/v1/apps/${appId}/seo/keywords/import`).send({ text: 'grief support app\nmemorial app india', country: 'IN' }).expect(200);
    expect(r2.body).toMatchObject({ imported: 2, created: 1, updated: 1 });

    const ins = await a.as('get', `/api/v1/ai/insights/${appId}`).expect(200);
    const kw = Object.fromEntries((ins.body.keywords as { keyword: string }[]).map((k) => [k.keyword, k]));
    expect(kw['grief support app']).toMatchObject({ searchVolume: 1300, difficulty: 34, cpc: 0.42, source: 'semrush', estimatedPopularity: 'medium', competition: 'low' });
    expect(kw['memorial app india']).toMatchObject({ searchVolume: null, source: 'semrush' });
    expect(ins.body.keywords[0].keyword).toBe('grief support app'); // highest volume first

    await a.as('post', `/api/v1/apps/${appId}/seo/keywords/import`).send({ text: '   ' }).expect(400);
  });

  it('connects Search Console, pulls with a service account, and reports striking-distance queries and gaps', async () => {
    const { a, appId } = await setup();
    await a.as('put', `/api/v1/apps/${appId}/attribution/SEARCH_CONSOLE`).send({ config: { siteUrl: 'not a url' }, secret: '{}' }).expect(400);
    const saved = await a.as('put', `/api/v1/apps/${appId}/attribution/SEARCH_CONSOLE`).send({ config: { siteUrl: 'https://beyondlife.family' }, secret: JSON.stringify({ client_email: 'sa@x.iam.gserviceaccount.com', private_key: 'k' }) }).expect(200);
    const src = await prisma.attributionSource.findUniqueOrThrow({ where: { id: saved.body.id } });
    expect((src.config as { siteUrl: string }).siteUrl).toBe('https://beyondlife.family/');

    await a.as('post', `/api/v1/apps/${appId}/seo/keywords/import`).send({ text: 'Keyword,Volume,KD %\ntalk to late mother ai,2400,20\nmemorial website,5000,60\n' }).expect(200);

    const calls: { url: string; body: { startRow: number; dimensions: string[] } }[] = [];
    jest.spyOn(global, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      calls.push({ url, body: JSON.parse(String(init?.body)) });
      const rows = [
        { keys: [day(3), 'beyondlife', 'https://beyondlife.family/', 'ind'], clicks: 20, impressions: 40, position: 1.2 },
        { keys: [day(3), 'memorial website', 'https://beyondlife.family/', 'ind'], clicks: 1, impressions: 300, position: 11.5 },
        { keys: [day(4), 'memorial website', 'https://beyondlife.family/', 'usa'], clicks: 0, impressions: 100, position: 14.3 },
      ];
      return new Response(JSON.stringify({ rows }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    const out = await app.get(AttributionService).pull(src.id) as { rows: number };
    expect(out.rows).toBe(3);
    expect(calls[0].url).toBe(`https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent('https://beyondlife.family/')}/searchAnalytics/query`);
    expect(calls[0].body.dimensions).toEqual(['date', 'query', 'page', 'country']);
    // A re-pull replaces the window instead of double counting.
    await app.get(AttributionService).pull(src.id);
    jest.restoreAllMocks();

    const seo = await a.as('get', `/api/v1/apps/${appId}/seo`).expect(200);
    expect(seo.body.searchConsole).toMatchObject({ status: 'CONNECTED', siteUrl: 'https://beyondlife.family/' });
    expect(seo.body.search.totals).toMatchObject({ clicks: 21, impressions: 440 });
    expect(seo.body.search.striking).toEqual([{ query: 'memorial website', clicks: 1, impressions: 400, position: 12.2 }]);
    expect(seo.body.gaps.map((g: { keyword: string }) => g.keyword)).toEqual(['talk to late mother ai']); // "memorial website" already shows up
    // AI research keywords fill the gaps automatically (after measured ones), ranked by estimated popularity.
    await prisma.keywordResearch.createMany({ data: [
      { organizationId: a.orgId, applicationId: appId, country: 'IN', keyword: 'grief journal app', relevance: 0.9, estimatedPopularity: 'medium', source: 'ai_grounded' },
      { organizationId: a.orgId, applicationId: appId, country: 'IN', keyword: 'online memorial for mother', relevance: 0.7, estimatedPopularity: 'high', source: 'ai_grounded' },
      { organizationId: a.orgId, applicationId: appId, country: 'IN', keyword: 'beyondlife', relevance: 1, estimatedPopularity: 'high', source: 'ai_grounded' },
    ] });
    const seo2 = await a.as('get', `/api/v1/apps/${appId}/seo`).expect(200);
    expect(seo2.body.gaps.map((g: { keyword: string }) => g.keyword)).toEqual(['talk to late mother ai', 'online memorial for mother', 'grief journal app']); // "beyondlife" already shows up
    expect(seo2.body.totalKeywords).toBe(5);

    const ctx = await app.get(SeoService).agentContext(a.orgId, appId);
    expect(ctx?.keyword_data[0]).toMatchObject({ keyword: 'memorial website', monthly_searches: 5000 });
    expect(ctx?.search_console?.striking_distance).toHaveLength(1);

    // Another organization cannot read it.
    const other = await signUp(app, 'Other');
    await other.as('get', `/api/v1/apps/${appId}/seo`).expect(404);
    await other.as('post', `/api/v1/apps/${appId}/seo/keywords/import`).send({ text: 'x' }).expect(404);
  });

  it('explains a missing Search Console permission', async () => {
    const { a, appId } = await setup();
    const saved = await a.as('put', `/api/v1/apps/${appId}/attribution/SEARCH_CONSOLE`).send({ config: { siteUrl: 'sc-domain:BeyondLife.family' }, secret: JSON.stringify({ client_email: 'sa@x.iam.gserviceaccount.com', private_key: 'k' }) }).expect(200);
    jest.spyOn(global, 'fetch').mockResolvedValue(new Response('{"error":{"code":403}}', { status: 403 }));
    await expect(app.get(AttributionService).pull(saved.body.id)).rejects.toThrow(/Add sa@x\.iam\.gserviceaccount\.com as a user/);
    jest.restoreAllMocks();
    jest.spyOn(global, 'fetch').mockResolvedValue(new Response('{"error":{"code":403,"message":"Google Search Console API has not been used in project 123 before or it is disabled.","status":"PERMISSION_DENIED"}}', { status: 403 }));
    await expect(app.get(AttributionService).pull(saved.body.id)).rejects.toThrow(/API is not enabled/);
    jest.restoreAllMocks();
    const src = await prisma.attributionSource.findUniqueOrThrow({ where: { id: saved.body.id } });
    expect(src).toMatchObject({ status: 'ERROR', config: { siteUrl: 'sc-domain:beyondlife.family' } });
  });
});
