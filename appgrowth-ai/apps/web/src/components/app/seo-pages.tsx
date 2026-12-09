'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, CheckCircle2, ChevronDown, ChevronRight, ExternalLink, Eye, FileText, Globe, Loader2, PenLine, RefreshCw, Trash2, TrendingUp, XCircle } from 'lucide-react';
import { Fragment, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { NativeSelect } from '@/components/app/native-select';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api, errorMessage } from '@/lib/api';
import { ago } from '@/lib/format';

export interface Settings { appId: string; websiteUrl: string; seoPathPrefix: string; seoAutoWrite: boolean; seoAutoPublish: boolean; seoPagesPerWeek: number; pagesBase: string | null; sourceBase: string }
interface QueryStat { query: string; clicks: number; impressions: number; position: number | null }
export interface Impact {
  clicks: number; impressions: number; position: number | null; queries: number; firstSeen: string;
  clicks7: number; impressions7: number; position7: number | null; clicksPrev7: number; impressionsPrev7: number; positionPrev7: number | null;
  weekly: { week: string; clicks: number; impressions: number; position: number | null }[];
  topQueries: QueryStat[];
  keyword: (QueryStat & { firstPosition: number | null; currentPosition: number | null; bestPosition: number | null }) | null;
}
export interface PageRow { id: string; keyword: string; slug: string; title: string; metaDescription: string; status: string; reviewNotes: string[]; publishedAt: string | null; updatedAt: string; liveUrl: string | null; impact: Impact | null }
interface Pages { searchDataThrough: string | null; pages: PageRow[]; writing: { id: string; keyword: string; status: string; createdAt: string }[] }

export const STATUS_LABEL: Record<string, { label: string; variant: 'default' | 'secondary' | 'outline' | 'destructive' }> = {
  PUBLISHED: { label: 'live', variant: 'default' }, DRAFT: { label: 'draft', variant: 'outline' }, NEEDS_REVIEW: { label: 'check facts', variant: 'destructive' }, ARCHIVED: { label: 'archived', variant: 'secondary' },
};

export function useSeoPages(appId: string) {
  return useQuery({ queryKey: ['seo-pages', appId], queryFn: () => api<Pages>(`/apps/${appId}/seo/pages`), enabled: !!appId, refetchInterval: (q) => (q.state.data?.writing.length ? 8000 : false) });
}

export function useWritePage(appId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (keyword: string) => api<{ alreadyRunning: boolean }>(`/apps/${appId}/seo/pages`, { body: { keyword } }),
    onSuccess: (r) => { toast.success(r.alreadyRunning ? 'Already writing this page' : 'Writing the page. It takes about a minute.'); qc.invalidateQueries({ queryKey: ['seo-pages', appId] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
}

/** Website, path and automation settings, plus the one-time forwarding rule for the website. */
export function SiteSettings({ appId, canEdit }: { appId: string; canEdit: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['seo-settings', appId], queryFn: () => api<Settings>(`/apps/${appId}/seo/settings`), enabled: !!appId });
  const [f, setF] = useState<Settings | null>(null);
  useEffect(() => { if (q.data) setF(q.data); }, [q.data]);
  const [check, setCheck] = useState<{ ok: boolean; detail: string } | null>(null);
  const [howto, setHowto] = useState('caddy');
  const save = useMutation({
    mutationFn: (s: Settings) => api<Settings>(`/apps/${appId}/seo/settings`, { method: 'PATCH', body: { websiteUrl: s.websiteUrl, pathPrefix: s.seoPathPrefix, autoWrite: s.seoAutoWrite, autoPublish: s.seoAutoPublish, pagesPerWeek: s.seoPagesPerWeek } }),
    onSuccess: (r) => { qc.setQueryData(['seo-settings', appId], r); toast.success('Saved'); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const run = useMutation({ mutationFn: () => api<{ ok: boolean; detail: string }>(`/apps/${appId}/seo/site-check`), onSuccess: setCheck, onError: (e) => toast.error(errorMessage(e)) });
  if (!f || !q.data) return null;
  const p = f.seoPathPrefix || '/guides'; const src = q.data.sourceBase; const host = src.replace(/^https?:\/\//, '').split('/')[0];
  const snippets: Record<string, string> = {
    caddy: `handle_path ${p}* {\n  rewrite * ${new URL(src).pathname}{path}\n  reverse_proxy https://${host} {\n    header_up Host ${host}\n  }\n}`,
    nginx: `location ${p}/ {\n  proxy_pass ${src}/;\n  proxy_set_header Host ${host};\n  proxy_ssl_server_name on;\n}\nlocation = ${p} { return 301 ${p}/; }`,
    next: `// next.config.js\nasync rewrites() {\n  return [\n    { source: '${p}', destination: '${src}' },\n    { source: '${p}/:path*', destination: '${src}/:path*' },\n  ];\n}`,
    netlify: `# _redirects\n${p}    ${src}    200\n${p}/*  ${src}/:splat  200`,
  };
  const dirty = JSON.stringify(f) !== JSON.stringify(q.data);
  return (
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2"><Globe className="size-4" /> Website &amp; automatic pages</CardTitle>
        <CardDescription>Every Monday AppGrowth writes pages for the top content gaps and publishes them on the app&rsquo;s website. A page waits for you only if the writer flags facts it couldn&rsquo;t confirm. Search Console then measures each page, and its keyword leaves the gaps list once it ranks.</CardDescription></CardHeader>
      <CardContent className="space-y-4 text-sm">
        <form className="grid gap-3 md:grid-cols-[2fr_1fr]" onSubmit={(e) => { e.preventDefault(); save.mutate(f); }}>
          <div className="space-y-1"><Label htmlFor="seo-web" className="text-xs">App website</Label><Input id="seo-web" placeholder="https://example.com" value={f.websiteUrl} disabled={!canEdit} onChange={(e) => setF({ ...f, websiteUrl: e.target.value })} /></div>
          <div className="space-y-1"><Label htmlFor="seo-prefix" className="text-xs">Pages live under</Label><Input id="seo-prefix" placeholder="/guides" value={f.seoPathPrefix} disabled={!canEdit} onChange={(e) => setF({ ...f, seoPathPrefix: e.target.value })} /></div>
          <label className="flex items-center gap-2"><Switch checked={f.seoAutoWrite} disabled={!canEdit} onCheckedChange={(v) => setF({ ...f, seoAutoWrite: v })} aria-label="Write pages automatically" />Write pages automatically every week</label>
          <div className="flex items-center gap-2"><Label htmlFor="seo-ppw" className="text-xs">Pages per week</Label><NativeSelect id="seo-ppw" className="w-20" value={String(f.seoPagesPerWeek)} disabled={!canEdit} onChange={(e) => setF({ ...f, seoPagesPerWeek: Number(e.target.value) })} options={[1, 2, 3, 4, 5, 7].map((n) => ({ value: String(n), label: String(n) }))} /></div>
          <label className="flex items-center gap-2 md:col-span-2"><Switch checked={f.seoAutoPublish} disabled={!canEdit} onCheckedChange={(v) => setF({ ...f, seoAutoPublish: v })} aria-label="Publish automatically" />Publish automatically (pages flagged for a fact check always wait for you)</label>
          {canEdit && <div className="md:col-span-2"><Button type="submit" size="sm" disabled={!dirty || save.isPending}>Save</Button></div>}
        </form>
        {q.data.pagesBase && <div className="space-y-2 rounded-lg border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p>Pages appear at <a className="font-medium text-primary hover:underline" href={`${q.data.pagesBase}/`} target="_blank" rel="noreferrer">{q.data.pagesBase}/</a>, with a sitemap at <code className="text-xs">{q.data.pagesBase}/sitemap.xml</code></p>
            <Button size="sm" variant="outline" onClick={() => run.mutate()} disabled={run.isPending}>{run.isPending ? <Loader2 className="animate-spin" /> : <RefreshCw />} Check setup</Button>
          </div>
          {check && <Alert variant={check.ok ? 'default' : 'destructive'}>{check.ok ? <CheckCircle2 /> : <XCircle />}<AlertDescription>{check.detail}</AlertDescription></Alert>}
          {!check?.ok && <>
            <p className="text-muted-foreground">One-time setup: tell the website to forward <code>{p}</code> to AppGrowth. Pick how the site is hosted and add this rule:</p>
            <NativeSelect aria-label="Website hosting" className="w-56" value={howto} onChange={(e) => setHowto(e.target.value)} options={[{ value: 'caddy', label: 'Caddy' }, { value: 'nginx', label: 'Nginx' }, { value: 'next', label: 'Next.js / Vercel' }, { value: 'netlify', label: 'Netlify' }]} />
            <pre className="overflow-x-auto rounded-md bg-muted p-3 text-xs">{snippets[howto]}</pre>
            <p className="text-xs text-muted-foreground">Then submit <code>{q.data.pagesBase}/sitemap.xml</code> in Search Console → Sitemaps, so Google finds new pages quickly.</p>
          </>}
        </div>}
      </CardContent>
    </Card>
  );
}

function Preview({ appId, page, onClose }: { appId: string; page: PageRow | null; onClose: () => void }) {
  const q = useQuery({ queryKey: ['seo-preview', page?.id], queryFn: () => api<{ html: string; sources: { claim: string; url: string }[]; reviewNotes: string[] }>(`/apps/${appId}/seo/pages/${page!.id}/preview`), enabled: !!page });
  return (
    <Dialog open={!!page} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader><DialogTitle>{page?.title}</DialogTitle><DialogDescription>Keyword: {page?.keyword}{page?.liveUrl && <> · <a className="text-primary hover:underline" href={page.liveUrl} target="_blank" rel="noreferrer">open live page</a></>}</DialogDescription></DialogHeader>
        {q.data?.reviewNotes.length ? <Alert variant="destructive"><AlertDescription><p className="font-medium">Check before publishing:</p><ul className="list-disc pl-5">{q.data.reviewNotes.map((n) => <li key={n}>{n}</li>)}</ul></AlertDescription></Alert> : null}
        {q.data ? <iframe title="Page preview" sandbox="" srcDoc={q.data.html} className="h-[60vh] w-full rounded-lg border bg-white" /> : <Loader2 className="mx-auto animate-spin" />}
        {q.data?.sources.length ? <div className="text-xs"><p className="font-medium">Sources the writer used</p><ul className="list-disc pl-5">{q.data.sources.slice(0, 12).map((s, i) => <li key={i}><a className="text-primary hover:underline" href={s.url} target="_blank" rel="noreferrer">{s.claim || s.url}</a></li>)}</ul></div> : null}
      </DialogContent>
    </Dialog>
  );
}

const n = (v: number) => v.toLocaleString();
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
/** Monday of the week a page went live (local time), as YYYY-MM-DD. */
function weekOf(iso: string) { const d = new Date(iso); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }

/** Change in Google position; positive = moved up (a lower number is better). */
function RankMove({ from, to }: { from: number | null | undefined; to: number | null | undefined }) {
  if (from == null || to == null) return null;
  const d = Math.round((from - to) * 10) / 10;
  if (Math.abs(d) < 0.5) return <span className="text-xs text-muted-foreground">±0</span>;
  return d > 0
    ? <span className="inline-flex items-center text-xs font-medium text-emerald-600 dark:text-emerald-400"><ArrowUp className="size-3" />{d}</span>
    : <span className="inline-flex items-center text-xs font-medium text-red-600 dark:text-red-400"><ArrowDown className="size-3" />{-d}</span>;
}

function Pct({ now, prev }: { now: number; prev: number }) {
  if (!prev) return now ? <span className="text-xs text-emerald-600 dark:text-emerald-400">new</span> : null;
  const p = Math.round(((now - prev) / prev) * 100);
  return <span className={`text-xs ${p >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>{p >= 0 ? '+' : ''}{p}%</span>;
}

/** What each week's batch of pages has brought in on Google since it was published. */
function WeeklyImpact({ pages, through }: { pages: PageRow[]; through: string | null }) {
  const live = pages.filter((p) => p.status === 'PUBLISHED' && p.publishedAt);
  if (!live.length) return null;
  const weeks = new Map<string, PageRow[]>();
  for (const p of live) { const w = weekOf(p.publishedAt!); weeks.set(w, [...(weeks.get(w) ?? []), p]); }
  const rows = [...weeks.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([week, ps]) => {
    const withRank = ps.filter((p) => p.impact?.keyword?.firstPosition != null && p.impact.keyword.currentPosition != null);
    return {
      week, count: ps.length, onGoogle: ps.filter((p) => p.impact?.impressions).length,
      impressions: ps.reduce((t, p) => t + (p.impact?.impressions ?? 0), 0), clicks: ps.reduce((t, p) => t + (p.impact?.clicks ?? 0), 0),
      queries: ps.reduce((t, p) => t + (p.impact?.queries ?? 0), 0),
      first: withRank.length ? withRank.reduce((t, p) => t + p.impact!.keyword!.firstPosition!, 0) / withRank.length : null,
      now: withRank.length ? withRank.reduce((t, p) => t + p.impact!.keyword!.currentPosition!, 0) / withRank.length : null,
    };
  });
  const tot = { impressions: rows.reduce((t, r) => t + r.impressions, 0), clicks: rows.reduce((t, r) => t + r.clicks, 0), queries: rows.reduce((t, r) => t + r.queries, 0) };
  return (
    <div className="mb-4 rounded-lg border p-3">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-medium"><TrendingUp className="size-4" /> Impact by week published</p>
        <p className="text-xs text-muted-foreground">{live.length} live page{live.length === 1 ? '' : 's'} · {n(tot.impressions)} impressions · {n(tot.clicks)} clicks · {n(tot.queries)} searches found them{through ? ` · Google data through ${day(through)}` : ''}</p>
      </div>
      <div className="overflow-x-auto"><Table>
        <TableHeader><TableRow><TableHead>Week of</TableHead><TableHead className="text-right">Pages</TableHead><TableHead className="text-right">Impressions</TableHead><TableHead className="text-right">Clicks</TableHead><TableHead className="text-right">Searches</TableHead><TableHead className="text-right">Target keyword rank</TableHead></TableRow></TableHeader>
        <TableBody>{rows.map((r) => (
          <TableRow key={r.week}>
            <TableCell>{new Date(`${r.week}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}</TableCell>
            <TableCell className="text-right">{r.count}{r.onGoogle < r.count && <span className="text-xs text-muted-foreground"> ({r.onGoogle} on Google)</span>}</TableCell>
            <TableCell className="text-right">{n(r.impressions)}</TableCell>
            <TableCell className="text-right">{n(r.clicks)}</TableCell>
            <TableCell className="text-right">{n(r.queries)}</TableCell>
            <TableCell className="text-right">{r.now != null ? <span className="inline-flex items-center gap-2">#{r.first!.toFixed(1)} → <b>#{r.now.toFixed(1)}</b> <RankMove from={r.first} to={r.now} /></span> : <span className="text-xs text-muted-foreground">not ranking yet</span>}</TableCell>
          </TableRow>))}</TableBody>
      </Table></div>
      {!tot.impressions && <p className="mt-2 text-xs text-muted-foreground">New pages usually show up in Google Search Console 3–7 days after publishing, and rankings settle over a few weeks. Numbers here update daily.</p>}
    </div>
  );
}

/** Weekly bars and the searches a page appears for. */
function ImpactDetail({ p }: { p: PageRow }) {
  const i = p.impact;
  if (!i) return <p className="text-sm text-muted-foreground">{p.status === 'PUBLISHED' ? 'Not in Google Search Console yet. New pages usually appear within 3–7 days; submit the guides sitemap in Search Console to speed it up.' : 'Publish the page to start tracking it on Google.'}</p>;
  const max = Math.max(...i.weekly.map((w) => w.impressions), 1);
  const k = i.keyword;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div>
        <p className="mb-2 text-xs font-medium text-muted-foreground">Impressions per week (position)</p>
        <div className="flex h-24 items-end gap-1">{i.weekly.map((w) => (
          <div key={w.week} className="flex flex-1 flex-col items-center gap-1" title={`Week of ${day(w.week)}: ${n(w.impressions)} impressions, ${n(w.clicks)} clicks${w.position != null ? `, position ${w.position}` : ''}`}>
            <div className="w-full rounded-t bg-primary/70" style={{ height: `${Math.max(4, (w.impressions / max) * 72)}px` }} />
            <span className="text-[10px] text-muted-foreground">{w.position != null ? `#${Math.round(w.position)}` : '–'}</span>
          </div>))}</div>
        <p className="mt-1 text-xs text-muted-foreground">First seen on Google {day(i.firstSeen)} · average position {i.position ?? '–'}</p>
      </div>
      <div className="space-y-2 text-sm">
        <p className="text-xs font-medium text-muted-foreground">Target keyword</p>
        {k ? <p><b>{k.query}</b>: #{k.firstPosition ?? '–'} in its first week → <b>#{k.currentPosition ?? k.position ?? '–'}</b> now <RankMove from={k.firstPosition} to={k.currentPosition} /> · best #{k.bestPosition ?? '–'} · {n(k.impressions)} impressions, {n(k.clicks)} clicks</p>
          : <p className="text-muted-foreground">&ldquo;{p.keyword}&rdquo; doesn&rsquo;t rank for this page yet.</p>}
        {i.topQueries.length > 0 && <>
          <p className="pt-1 text-xs font-medium text-muted-foreground">Other searches it shows up for</p>
          <ul className="space-y-1">{i.topQueries.map((q) => <li key={q.query} className="flex justify-between gap-2"><span className="truncate">{q.query}</span><span className="shrink-0 text-xs text-muted-foreground">#{q.position ?? '–'} · {n(q.impressions)} impr · {n(q.clicks)} clicks</span></li>)}</ul>
        </>}
      </div>
    </div>
  );
}

export function PagesCard({ appId, canEdit, canRun }: { appId: string; canEdit: boolean; canRun: boolean }) {
  const qc = useQueryClient(); const q = useSeoPages(appId); const write = useWritePage(appId);
  const [preview, setPreview] = useState<PageRow | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (id: string) => setOpen((o) => { const x = new Set(o); if (x.has(id)) x.delete(id); else x.add(id); return x; });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['seo-pages', appId] }); qc.invalidateQueries({ queryKey: ['seo', appId] }); };
  const status = useMutation({ mutationFn: (v: { id: string; status: string }) => api(`/apps/${appId}/seo/pages/${v.id}`, { method: 'PATCH', body: { status: v.status } }), onSuccess: (_, v) => { toast.success(v.status === 'PUBLISHED' ? 'Published' : 'Taken offline'); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const del = useMutation({ mutationFn: (id: string) => api(`/apps/${appId}/seo/pages/${id}`, { method: 'DELETE' }), onSuccess: () => { toast.success('Deleted'); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const d = q.data;
  return (
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2"><FileText className="size-4" /> Pages</CardTitle><CardDescription>Written by the SEO page writer from live web research. Open one to read it as visitors will; expand a row to see how it is doing on Google.</CardDescription></CardHeader>
      <CardContent>
        {d?.writing.length ? <Alert className="mb-3"><Loader2 className="animate-spin" /><AlertDescription>Writing: {d.writing.map((w) => w.keyword).join(', ')}</AlertDescription></Alert> : null}
        {d?.pages.length ? <WeeklyImpact pages={d.pages} through={d.searchDataThrough} /> : null}
        {!d?.pages.length ? <p className="text-sm text-muted-foreground">No pages yet. They&rsquo;re written every Monday once the website is set, or use &ldquo;Write page&rdquo; on any content gap.</p> : <div className="overflow-x-auto"><Table>
          <TableHeader><TableRow><TableHead>Page</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Google, last 7 days</TableHead><TableHead className="text-right">Keyword rank</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
          <TableBody>{d.pages.map((p) => { const st = STATUS_LABEL[p.status] ?? STATUS_LABEL.DRAFT; const i = p.impact; const k = i?.keyword; return (
            <Fragment key={p.id}>
            <TableRow>
              <TableCell className="max-w-md"><div className="flex items-start gap-1"><Button size="icon-sm" variant="ghost" className="-ml-2 shrink-0" aria-label={open.has(p.id) ? 'Hide Google results' : 'Show Google results'} aria-expanded={open.has(p.id)} onClick={() => toggle(p.id)}>{open.has(p.id) ? <ChevronDown /> : <ChevronRight />}</Button><div className="min-w-0"><p className="truncate font-medium" title={p.title}>{p.title}</p><p className="truncate text-xs text-muted-foreground">{p.keyword}{p.liveUrl && <> · <a className="text-primary hover:underline" href={p.liveUrl} target="_blank" rel="noreferrer">{p.liveUrl.replace(/^https?:\/\//, '')} <ExternalLink className="inline size-3" /></a></>}</p><p className="text-xs text-muted-foreground">{p.publishedAt ? `Published ${ago(p.publishedAt)}` : `Updated ${ago(p.updatedAt)}`}</p></div></div></TableCell>
              <TableCell><Badge variant={st.variant}>{st.label}</Badge></TableCell>
              <TableCell className="whitespace-nowrap text-right">{i ? <><p>{n(i.impressions7)} impr <Pct now={i.impressions7} prev={i.impressionsPrev7} /></p><p className="text-xs text-muted-foreground">{n(i.clicks7)} clicks · {n(i.impressions)} total</p></> : <span className="text-xs text-muted-foreground">{p.status === 'PUBLISHED' ? 'waiting for Google' : '–'}</span>}</TableCell>
              <TableCell className="whitespace-nowrap text-right">{k ? <><p className="inline-flex items-center gap-1.5"><b>#{k.currentPosition ?? k.position}</b> <RankMove from={k.firstPosition} to={k.currentPosition} /></p><p className="text-xs text-muted-foreground">from #{k.firstPosition ?? '–'} · best #{k.bestPosition ?? '–'}</p></> : <span className="text-xs text-muted-foreground">{i ? 'not ranking yet' : '–'}</span>}</TableCell>
              <TableCell className="text-right"><div className="flex justify-end gap-1">
                <Button size="icon-sm" variant="ghost" aria-label="Preview" onClick={() => setPreview(p)}><Eye /></Button>
                {canEdit && p.status !== 'PUBLISHED' && <Button size="sm" variant="outline" onClick={() => status.mutate({ id: p.id, status: 'PUBLISHED' })}>Publish</Button>}
                {canEdit && p.status === 'PUBLISHED' && <Button size="sm" variant="ghost" onClick={() => status.mutate({ id: p.id, status: 'DRAFT' })}>Unpublish</Button>}
                {canRun && <Button size="icon-sm" variant="ghost" aria-label="Rewrite" title="Rewrite" onClick={() => write.mutate(p.keyword)}><PenLine /></Button>}
                {canEdit && <Button size="icon-sm" variant="ghost" aria-label="Delete" onClick={() => { if (confirm(`Delete “${p.title}”?${p.status === 'PUBLISHED' ? ' It will disappear from the website.' : ''}`)) del.mutate(p.id); }}><Trash2 /></Button>}
              </div></TableCell>
            </TableRow>
            {open.has(p.id) && <TableRow className="hover:bg-transparent"><TableCell colSpan={5} className="bg-muted/30"><ImpactDetail p={p} /></TableCell></TableRow>}
            </Fragment>); })}</TableBody>
        </Table></div>}
      </CardContent>
      <Preview appId={appId} page={preview} onClose={() => setPreview(null)} />
    </Card>
  );
}
