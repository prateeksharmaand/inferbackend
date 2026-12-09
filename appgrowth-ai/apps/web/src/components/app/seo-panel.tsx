'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, RefreshCw, Search, Sparkles, Upload } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { ChartCard, Lines } from '@/components/app/charts';
import { PagesCard, STATUS_LABEL, SiteSettings, useSeoPages, useWritePage } from '@/components/app/seo-pages';
import { EmptyBlock, ErrorBlock, LoadingBlock, Stat } from '@/components/app/states';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { api, errorMessage } from '@/lib/api';
import { ago, num } from '@/lib/format';

interface Agg { clicks: number; impressions: number; position: number | null }
interface Seo {
  searchConsole: { id: string; siteUrl: string; status: string; statusDetail: string; lastSyncedAt: string | null } | null;
  search: { from: string; to: string; days: number; totals: Agg & { ctr: number }; topQueries: (Agg & { query: string })[]; topPages: (Agg & { page: string })[]; striking: (Agg & { query: string })[]; daily: { date: string; clicks: number; impressions: number; position: number | null }[] } | null;
  gaps: { keyword: string; source: string; searchVolume: number | null; difficulty: number | null; estimatedPopularity: string; competition: string; page: { id: string; status: string; liveUrl: string | null } | null }[];
  totalKeywords: number;
  importedKeywords: number;
}
interface ImportResult { imported: number; created: number; updated: number; skipped: number; columns: string[]; country: string }

const pos = (p: number | null) => (p == null ? '—' : p.toFixed(1));
const ctr = (a: Agg) => (a.impressions ? `${((a.clicks / a.impressions) * 100).toFixed(1)}%` : '—');

function QueryTable({ rows, label = 'Query', empty }: { rows: (Agg & { query?: string; page?: string })[]; label?: string; empty: string }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <div className="max-h-96 overflow-auto"><Table>
      <TableHeader><TableRow><TableHead>{label}</TableHead><TableHead className="text-right">Clicks</TableHead><TableHead className="text-right">Impressions</TableHead><TableHead className="text-right">CTR</TableHead><TableHead className="text-right">Position</TableHead></TableRow></TableHeader>
      <TableBody>{rows.map((r) => { const key = r.query ?? r.page ?? ''; return (
        <TableRow key={key}>
          <TableCell className="max-w-72 truncate" title={key}>{r.page ? <a className="hover:underline" href={r.page} target="_blank" rel="noreferrer">{r.page.replace(/^https?:\/\//, '')}</a> : key}</TableCell>
          <TableCell className="text-right tabular">{num(r.clicks)}</TableCell><TableCell className="text-right tabular">{num(r.impressions)}</TableCell>
          <TableCell className="text-right tabular">{ctr(r)}</TableCell><TableCell className="text-right tabular">{pos(r.position)}</TableCell>
        </TableRow>); })}</TableBody>
    </Table></div>
  );
}

/** Keyword data pasted/exported from Semrush (free plan works: no API). */
export function KeywordImport({ appId, defaultCountry = 'IN' }: { appId: string; defaultCountry?: string }) {
  const qc = useQueryClient(); const [text, setText] = useState(''); const [country, setCountry] = useState(defaultCountry);
  const run = useMutation({
    mutationFn: () => api<ImportResult>(`/apps/${appId}/seo/keywords/import`, { body: { text, country: country.trim().toUpperCase(), source: 'semrush' } }),
    onSuccess: (r) => {
      toast.success(`Imported ${r.imported} keywords for ${r.country} (${r.created} new, ${r.updated} updated)${r.columns.length > 1 ? ` · read ${r.columns.join(', ')}` : ' · keywords only, no volumes found'}`);
      setText(''); qc.invalidateQueries({ queryKey: ['seo', appId] }); qc.invalidateQueries({ queryKey: ['insights', appId] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2"><Upload className="size-4" /> Optional: add exact search volumes</CardTitle>
        <CardDescription>Content gaps fill in automatically from AI research. To swap the AI estimates for real monthly search counts, paste keyword data here. Free Semrush account: open Keyword Magic Tool, Keyword Overview or Organic Research and run your search. Then export the CSV, or select the table and copy it, and paste it here. A plain list with one keyword per line also works. Volumes, difficulty, intent and positions are kept, and the AI research, ASO and strategy agents use them.</CardDescription></CardHeader>
      <CardContent>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run.mutate(); }}>
          <Textarea aria-label="Semrush data" required rows={6} className="font-mono text-xs" placeholder={'Keyword,Intent,Volume,Keyword Difficulty,CPC (USD)\nai game coach,Informational,1300,34,0.42'} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1"><Label htmlFor="kw-country" className="text-xs">Semrush database (country)</Label><Input id="kw-country" className="w-24 uppercase" maxLength={2} pattern="[A-Za-z]{2}" required value={country} onChange={(e) => setCountry(e.target.value)} /></div>
            <Button type="submit" disabled={run.isPending || !text.trim()}>Import</Button>
            <label className="text-xs text-primary hover:underline">
              <input type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" className="sr-only" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setText(await f.text()); e.target.value = ''; }} />
              or choose a CSV file
            </label>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

export function SeoPanel({ appId, canImport, canManage, canRun }: { appId: string; canImport: boolean; canManage: boolean; canRun: boolean }) {
  const qc = useQueryClient(); const [showImport, setShowImport] = useState(false);
  const q = useQuery({ queryKey: ['seo', appId], queryFn: () => api<Seo>(`/apps/${appId}/seo?days=28`), enabled: !!appId });
  const pagesQ = useSeoPages(appId); const write = useWritePage(appId);
  const writing = new Set(pagesQ.data?.writing.map((w) => w.keyword));
  const research = useMutation({
    mutationFn: () => api(`/ai/research`, { body: { applicationId: appId } }),
    onSuccess: () => { toast.success('Keyword research queued. Gaps update here when it finishes (about a minute).'); qc.invalidateQueries({ queryKey: ['executions'] }); setTimeout(() => qc.invalidateQueries({ queryKey: ['seo', appId] }), 90_000); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (q.isLoading) return <LoadingBlock rows={5} />;
  if (q.error) return <ErrorBlock error={q.error} retry={() => q.refetch()} />;
  const d = q.data!; const sc = d.searchConsole; const s = d.search;
  const daily: Record<string, string | number | null>[] = s?.daily.map((x) => ({ date: x.date, clicks: x.clicks, impressions: x.impressions })) ?? [];
  return (
    <div className="space-y-4">
      <SiteSettings appId={appId} canEdit={canImport} />
      <Card>
        <CardHeader><CardTitle className="flex flex-wrap items-center gap-2"><Search className="size-4" /> Google Search Console
          {sc && <Badge variant={sc.status === 'CONNECTED' ? 'secondary' : sc.status === 'ERROR' ? 'destructive' : 'outline'}>{sc.status.toLowerCase()}</Badge>}</CardTitle>
          <CardDescription>{sc ? <>{sc.siteUrl} · last pulled {ago(sc.lastSyncedAt)} · refreshed daily{s && <> · showing {s.from} to {s.to}</>}</> : 'Free organic search data for the app website: the queries people search, clicks, impressions and Google position.'}</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          {sc?.statusDetail && <Alert variant="destructive"><AlertDescription>{sc.statusDetail}</AlertDescription></Alert>}
          {!sc ? (
            <div className="space-y-2 text-sm text-muted-foreground">
              <ol className="list-decimal space-y-1 pl-5">
                <li>In Google Cloud, create a service account and download its JSON key. Enable the <span className="font-medium text-foreground">Google Search Console API</span>.</li>
                <li>In Search Console, open the website property and add the service account email under Settings → Users and permissions. <span className="font-medium text-foreground">Restricted</span> access is enough.</li>
                <li>In Integrations, under Install attribution, pick this app and choose <span className="font-medium text-foreground">Google Search Console</span>. Enter the property (for example <code>https://example.com/</code>) and paste the JSON.</li>
              </ol>
              {canManage && <Link href="/integrations"><Button size="sm" variant="outline">Open Integrations</Button></Link>}
            </div>
          ) : !s ? <p className="text-sm text-muted-foreground">No data yet. The first pull loads the last 90 days. Use “Pull now” in Integrations, or wait for the hourly health check.</p> : <>
            <div className="grid gap-3 sm:grid-cols-4">
              <Stat label="Clicks" value={num(s.totals.clicks)} /><Stat label="Impressions" value={num(s.totals.impressions)} />
              <Stat label="CTR" value={`${(s.totals.ctr * 100).toFixed(1)}%`} /><Stat label="Avg. position" value={pos(s.totals.position)} hint="lower is better" />
            </div>
            <ChartCard title="Daily clicks from Google" series={[{ key: 'clicks', label: 'Clicks', color: 'var(--series-1)' }]} rows={daily} fmt={(v) => num(v, true)}>
              <Lines rows={daily} series={[{ key: 'clicks', label: 'Clicks', color: 'var(--series-1)' }]} fmt={(v) => num(v, true)} />
            </ChartCard>
          </>}
        </CardContent>
      </Card>

      {s && <div className="grid gap-4 xl:grid-cols-2">
        <Card><CardHeader><CardTitle>Quick wins: striking distance</CardTitle><CardDescription>Queries where you already rank 4 to 20 and get impressions. Improving the matching page, its title or its internal links can lift these into the top 3, where most clicks go.</CardDescription></CardHeader>
          <CardContent><QueryTable rows={s.striking} empty="None yet. These appear as the site collects impressions." /></CardContent></Card>
        <Card><CardHeader><CardTitle>Top queries</CardTitle></CardHeader><CardContent><QueryTable rows={s.topQueries} empty="No queries yet." /></CardContent></Card>
        <Card className="xl:col-span-2"><CardHeader><CardTitle>Top pages</CardTitle></CardHeader><CardContent><QueryTable rows={s.topPages} label="Page" empty="No pages yet." /></CardContent></Card>
      </div>}

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1.5"><CardTitle>Content gaps</CardTitle>
              <CardDescription>Searches people make for apps like this where your website doesn&rsquo;t show up in Google yet. Each is a candidate for a page, blog post, FAQ or store listing keyword. Filled automatically from AI web research and updated after every Search Console pull. Measured volumes come first, then AI estimates.</CardDescription></div>
            {canRun && <Button size="sm" variant="outline" onClick={() => research.mutate()} disabled={research.isPending}><RefreshCw /> Refresh keywords</Button>}
          </div>
        </CardHeader>
        <CardContent>
          {d.gaps.length ? <Table>
            <TableHeader><TableRow><TableHead>Keyword</TableHead><TableHead>Demand</TableHead><TableHead>Competition</TableHead><TableHead>Source</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>{d.gaps.map((g) => <TableRow key={g.keyword}>
              <TableCell>{g.keyword}</TableCell>
              <TableCell className="tabular">{g.searchVolume != null ? `${num(g.searchVolume)} / month` : <span className="text-muted-foreground">{g.estimatedPopularity} (est.)</span>}</TableCell>
              <TableCell className="tabular">{g.difficulty != null ? `${g.difficulty}/100` : <span className="text-muted-foreground">{g.competition} (est.)</span>}</TableCell>
              <TableCell><Badge variant={g.searchVolume != null ? 'default' : 'secondary'}>{g.searchVolume != null ? 'measured' : 'AI research'}</Badge></TableCell>
              <TableCell className="text-right"><div className="flex items-center justify-end gap-3">
                <a className="text-xs text-primary hover:underline" href={`https://www.google.com/search?q=${encodeURIComponent(g.keyword)}`} target="_blank" rel="noreferrer">see results <ExternalLink className="inline size-3" /></a>
                {writing.has(g.keyword) ? <Badge variant="outline">writing…</Badge> : g.page ? (g.page.liveUrl ? <a href={g.page.liveUrl} target="_blank" rel="noreferrer" title={g.page.liveUrl}><Badge className="cursor-pointer hover:opacity-90">open page <ExternalLink className="size-3" /></Badge></a> : <Badge variant={(STATUS_LABEL[g.page.status] ?? STATUS_LABEL.DRAFT).variant} title="Open it from the Pages list below">page {(STATUS_LABEL[g.page.status] ?? STATUS_LABEL.DRAFT).label}</Badge>)
                  : canRun && <Button size="sm" variant="outline" disabled={write.isPending} onClick={() => write.mutate(g.keyword)}>Write page</Button>}
              </div></TableCell></TableRow>)}</TableBody>
          </Table> : d.totalKeywords ? <EmptyBlock title="No gaps: your site shows up for every tracked keyword" description="Refresh keywords to look for new ones." />
            : <EmptyBlock icon={Sparkles} title="No keywords yet" description="AI research finds the searches people make for apps like this, using live web search." action={canRun ? <Button onClick={() => research.mutate()} disabled={research.isPending}><Sparkles /> Find keywords</Button> : undefined} />}
        </CardContent>
      </Card>

      <PagesCard appId={appId} canEdit={canImport} canRun={canRun} />

      {canImport && (showImport ? <KeywordImport appId={appId} /> : <button type="button" className="text-sm text-primary hover:underline" onClick={() => setShowImport(true)}>Have Semrush or Keyword Planner data? Add exact search volumes</button>)}
    </div>
  );
}
