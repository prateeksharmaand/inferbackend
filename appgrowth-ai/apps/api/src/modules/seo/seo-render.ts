/**
 * Renders published SEO pages as complete, self-contained HTML documents. Every piece of text comes from an AI agent
 * or a user, so everything is HTML-escaped; no markup from the model is ever passed through.
 */

export interface PageContent {
  intro: string;
  sections: { heading: string; paragraphs: string[]; bullets: string[] }[];
  faq: { question: string; answer: string }[];
  cta: string;
}
export interface SiteInfo {
  appId: string; appName: string; description: string; websiteUrl: string; prefix: string; color: string;
  stores: { platform: string; url: string }[];
}
export interface RenderPage { slug: string; title: string; metaDescription: string; h1: string; content: PageContent; publishedAt: Date | null; updatedAt: Date }

export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
/** JSON-LD inside <script>: escape "<" so the data can never close the script element. */
const ld = (o: unknown) => JSON.stringify(o).replace(/</g, '\\u003c');

export const baseUrl = (s: Pick<SiteInfo, 'websiteUrl' | 'prefix'>) => `${s.websiteUrl.replace(/\/+$/, '')}${s.prefix}`;
export const pageUrl = (s: Pick<SiteInfo, 'websiteUrl' | 'prefix'>, slug: string) => `${baseUrl(s)}/${slug}`;

/** Slug from a keyword or model suggestion: lowercase ascii words joined by hyphens. */
export function slugify(v: string): string {
  return v.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').split('-').slice(0, 10).join('-').slice(0, 80) || 'page';
}

const STORE_LABEL: Record<string, string> = { ANDROID: 'Get it on Google Play', IOS: 'Download on the App Store' };

/**
 * A website can supply its own design: an HTML page at <website>/appgrowth-template.html with its header, footer,
 * fonts and styles, and the comment <!--appgrowth:content--> where the article goes (and optionally
 * <!--appgrowth:head--> in <head> for the page's title and meta tags; otherwise they go just before </head>).
 * The template is the site owner's own HTML; only the generated parts are escaped.
 */
export const TEMPLATE_PATH = '/appgrowth-template.html';
export const CONTENT_MARK = '<!--appgrowth:content-->';
const HEAD_MARK = '<!--appgrowth:head-->';
export const usableTemplate = (t: string | null | undefined): t is string => !!t && t.includes(CONTENT_MARK) && /<\/head>/i.test(t) && /<body[\s>]/i.test(t);

/** Neutral styles for the generated blocks, inheriting the site's colours and fonts; a template can override any .ag-* rule. */
const TEMPLATE_CSS = `<style>
.ag-page{--ag-line:color-mix(in srgb,currentColor 16%,transparent)}
.ag-page .ag-meta{opacity:.7;font-size:.92em}
.ag-page .ag-lead{font-size:1.08em}
.ag-page .ag-cta{margin:2em 0;padding:22px;border:1px solid var(--ag-line);border-radius:16px}
.ag-page .ag-cta p{margin-top:0}
.ag-page .ag-actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:14px}
.ag-page details{border-bottom:1px solid var(--ag-line);padding:12px 0}.ag-page summary{cursor:pointer;font-weight:600}
.ag-page ul.ag-list{list-style:none;padding:0}.ag-page ul.ag-list li{padding:14px 0;border-bottom:1px solid var(--ag-line)}
.ag-page ul.ag-list a{font-weight:600;font-size:1.1em}
</style>`;

/** Stand-alone tags a template might carry that would clash with the page's own. */
function stripPageMeta(t: string): string {
  return t.replace(/<title[\s\S]*?<\/title>/gi, '')
    .replace(/<meta\s[^>]*(?:name|property)\s*=\s*["'](?:description|robots|og:[^"']*|twitter:[^"']*)["'][^>]*>/gi, '')
    .replace(/<link\s[^>]*rel\s*=\s*["']canonical["'][^>]*>/gi, '')
    .replace(/<script\s[^>]*application\/ld\+json[^>]*>[\s\S]*?<\/script>/gi, '');
}

function fromTemplate(site: SiteInfo, template: string, head: string, body: string, base?: string): string {
  const h = `${base ? `<base href="${esc(base)}">\n` : ''}<meta name="generator" content="AppGrowth">\n${head}\n${TEMPLATE_CSS}`;
  let t = stripPageMeta(template);
  t = t.includes(HEAD_MARK) ? t.replace(HEAD_MARK, () => h) : t.replace(/<\/head>/i, () => `${h}\n</head>`);
  t = t.replace(/<body([\s>])/i, (_m, c: string) => `<body data-appgrowth-site="${esc(site.appId)}"${c}`);
  return t.replace(CONTENT_MARK, () => `<div class="ag-page">\n${body}\n</div>`);
}

export interface RenderOpts { template?: string | null; base?: string }

function shell(site: SiteInfo, head: string, body: string, o: RenderOpts = {}): string {
  if (usableTemplate(o.template)) return fromTemplate(site, o.template, head, body, o.base);
  return builtIn(site, `${o.base ? `<base href="${esc(o.base)}">\n` : ''}${head}`, `<main>${body}</main>`);
}

function builtIn(site: SiteInfo, head: string, body: string): string {
  const c = /^#[0-9a-f]{6}$/i.test(site.color) ? site.color : '#4f46e5';
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="AppGrowth">
${head}
<style>
:root{--c:${c};--fg:#1f2430;--muted:#5b6170;--line:#e6e8ee;--bg:#fff;--soft:#f6f7fb}
@media (prefers-color-scheme:dark){:root{--fg:#e8eaf0;--muted:#a4a9b6;--line:#2a2e38;--bg:#12141a;--soft:#1a1d25}}
*{box-sizing:border-box}body{margin:0;font:17px/1.7 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--fg);background:var(--bg)}
a{color:var(--c)}header,main,footer{max-width:760px;margin:0 auto;padding:0 20px}
header{display:flex;justify-content:space-between;align-items:center;padding-top:18px;padding-bottom:18px;border-bottom:1px solid var(--line)}
header a.brand{font-weight:700;color:var(--fg);text-decoration:none}header nav a{margin-left:16px;font-size:15px}
main{padding-top:28px;padding-bottom:40px}h1{font-size:2rem;line-height:1.25;margin:.2em 0 .5em}h2{font-size:1.35rem;margin:1.8em 0 .5em}
.ag-lead{font-size:1.1rem;color:var(--muted)}.ag-meta{font-size:14px;color:var(--muted)}
.ag-cta{margin:2.2em 0;padding:22px;border-radius:14px;background:var(--soft);border:1px solid var(--line)}
.ag-cta p{margin:0 0 14px}.btn{display:inline-block;margin:4px 8px 4px 0;padding:10px 16px;border-radius:10px;background:var(--c);color:#fff;text-decoration:none;font-weight:600;font-size:15px}
.btn.alt{background:transparent;color:var(--c);border:1px solid var(--c)}
details{border-bottom:1px solid var(--line);padding:10px 0}summary{cursor:pointer;font-weight:600}
ul.ag-list{list-style:none;padding:0}ul.ag-list li{padding:14px 0;border-bottom:1px solid var(--line)}ul.ag-list a{font-weight:600;font-size:1.1rem;text-decoration:none}
footer{padding-top:20px;padding-bottom:40px;border-top:1px solid var(--line);font-size:14px;color:var(--muted)}
</style>
</head>
<body data-appgrowth-site="${esc(site.appId)}">
<header><a class="brand" href="${esc(site.websiteUrl)}">${esc(site.appName)}</a><nav><a href="${esc(baseUrl(site))}/">Guides</a><a href="${esc(site.websiteUrl)}">Home</a></nav></header>
${body}
<footer>© ${new Date().getUTCFullYear()} ${esc(site.appName)} · <a href="${esc(site.websiteUrl)}">${esc(site.websiteUrl.replace(/^https?:\/\//, ''))}</a></footer>
</body>
</html>`;
}

function ctaBlock(site: SiteInfo, text: string) {
  const buttons = site.stores.filter((s) => /^https:\/\//.test(s.url)).map((s, i) => `<a class="btn ag-btn${i ? ' alt ag-btn-alt' : ''}" href="${esc(s.url)}" rel="noopener">${esc(STORE_LABEL[s.platform] ?? 'Get the app')}</a>`).join('');
  return `<aside class="ag-cta"><p>${esc(text)}</p><div class="ag-actions">${buttons}<a class="btn ${buttons ? 'alt ag-btn-alt' : 'ag-btn'}" href="${esc(site.websiteUrl)}">Visit ${esc(site.appName)}</a></div></aside>`;
}

export function renderPage(site: SiteInfo, p: RenderPage, related: { slug: string; title: string }[], o: RenderOpts = {}): string {
  const url = pageUrl(site, p.slug);
  const c = p.content;
  const head = `<title>${esc(p.title)}</title>
<meta name="description" content="${esc(p.metaDescription)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="article"><meta property="og:title" content="${esc(p.title)}"><meta property="og:description" content="${esc(p.metaDescription)}"><meta property="og:url" content="${esc(url)}"><meta property="og:site_name" content="${esc(site.appName)}">
<meta name="twitter:card" content="summary">
<script type="application/ld+json">${ld({
    '@context': 'https://schema.org', '@graph': [
      { '@type': 'Article', headline: p.h1, description: p.metaDescription, mainEntityOfPage: url, datePublished: (p.publishedAt ?? p.updatedAt).toISOString(), dateModified: p.updatedAt.toISOString(), author: { '@type': 'Organization', name: site.appName, url: site.websiteUrl }, publisher: { '@type': 'Organization', name: site.appName, url: site.websiteUrl } },
      ...(c.faq.length ? [{ '@type': 'FAQPage', mainEntity: c.faq.map((f) => ({ '@type': 'Question', name: f.question, acceptedAnswer: { '@type': 'Answer', text: f.answer } })) }] : []),
      { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: site.appName, item: site.websiteUrl }, { '@type': 'ListItem', position: 2, name: 'Guides', item: `${baseUrl(site)}/` }, { '@type': 'ListItem', position: 3, name: p.h1, item: url }] },
    ],
  })}</script>`;
  const sections = c.sections.map((s) => `<h2>${esc(s.heading)}</h2>\n${s.paragraphs.map((x) => `<p>${esc(x)}</p>`).join('\n')}${s.bullets.length ? `\n<ul>${s.bullets.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>` : ''}`).join('\n');
  const faq = c.faq.length ? `<h2>Frequently asked questions</h2>\n${c.faq.map((f) => `<details><summary>${esc(f.question)}</summary><p>${esc(f.answer)}</p></details>`).join('\n')}` : '';
  const rel = related.length ? `<h2>More guides</h2><ul class="ag-related">${related.map((r) => `<li><a href="${esc(pageUrl(site, r.slug))}">${esc(r.title)}</a></li>`).join('')}</ul>` : '';
  const date = (p.publishedAt ?? p.updatedAt).toISOString().slice(0, 10);
  const body = `<article class="ag-article">
<h1>${esc(p.h1)}</h1>
<p class="ag-meta updated meta">Updated ${date}</p>
<p class="ag-lead">${esc(c.intro)}</p>
${sections}
${ctaBlock(site, c.cta)}
${faq}
${rel}
</article>`;
  return shell(site, head, body, o);
}

export function renderIndex(site: SiteInfo, pages: { slug: string; title: string; metaDescription: string }[], o: RenderOpts = {}): string {
  const url = `${baseUrl(site)}/`;
  const head = `<title>${esc(`Guides · ${site.appName}`)}</title>
<meta name="description" content="${esc(`Guides and answers from ${site.appName}. ${site.description}`.slice(0, 155))}">
<link rel="canonical" href="${esc(url)}">`;
  const list = pages.length ? `<ul class="ag-list">${pages.map((p) => `<li><a href="${esc(pageUrl(site, p.slug))}">${esc(p.title)}</a><div class="ag-meta">${esc(p.metaDescription)}</div></li>`).join('')}</ul>` : '<p>New guides are on the way.</p>';
  return shell(site, head, `<article class="ag-article"><h1>${esc(site.appName)} guides</h1>${list}${ctaBlock(site, site.description.slice(0, 200) || `Try ${site.appName}.`)}</article>`, o);
}

export function renderSitemap(site: SiteInfo, pages: { slug: string; updatedAt: Date }[]): string {
  const urls = [`<url><loc>${esc(`${baseUrl(site)}/`)}</loc></url>`, ...pages.map((p) => `<url><loc>${esc(pageUrl(site, p.slug))}</loc><lastmod>${p.updatedAt.toISOString().slice(0, 10)}</lastmod></url>`)];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}
