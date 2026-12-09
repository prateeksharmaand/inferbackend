import { renderIndex, renderPage, usableTemplate } from './seo-render';

const site = { appId: 'a1', appName: 'Demo', description: 'Demo app.', websiteUrl: 'https://demo.example', prefix: '/guides', color: '#112233', stores: [{ platform: 'IOS', url: 'https://apps.apple.com/app/id1' }] };
const page = {
  slug: 'hello', title: 'Hello <b>', metaDescription: 'Desc', h1: 'Hello & welcome', publishedAt: new Date('2026-12-01'), updatedAt: new Date('2026-12-02'),
  content: { intro: 'Intro <script>x</script>', sections: [{ heading: 'One', paragraphs: ['P1'], bullets: ['B1'] }], faq: [{ question: 'Q?', answer: 'A.' }], cta: 'Try it' },
};
const template = `<!doctype html><html><head><title>Old</title><meta name="description" content="old"><meta name="robots" content="noindex"><link rel="canonical" href="https://x/old">
<!--appgrowth:head--><link rel="stylesheet" href="/site.css"></head><body class="dark"><header>SITE HEADER $& $1</header><main><!--appgrowth:content--></main><footer>SITE FOOTER</footer></body></html>`;

describe('seo-render templates', () => {
  it('only accepts templates with the content marker', () => {
    expect(usableTemplate(template)).toBe(true);
    expect(usableTemplate('<html><head></head><body>no marker</body></html>')).toBe(false);
    expect(usableTemplate(null)).toBe(false);
  });

  it('puts the article inside the site design and replaces its page meta', () => {
    const html = renderPage(site, page, [{ slug: 'other', title: 'Other' }], { template });
    expect(html).toContain('SITE HEADER $& $1'); // template text kept literally
    expect(html).toContain('SITE FOOTER');
    expect(html).toMatch(/<body data-appgrowth-site="a1" class="dark">/);
    expect(html).toContain('<title>Hello &lt;b&gt;</title>');
    expect(html).not.toContain('<title>Old</title>');
    expect(html).not.toMatch(/noindex|content="old"|https:\/\/x\/old/);
    expect(html).toContain('<link rel="canonical" href="https://demo.example/guides/hello">');
    expect(html).toContain('Intro &lt;script&gt;x&lt;/script&gt;');
    expect(html.indexOf('<h1>Hello &amp; welcome</h1>')).toBeGreaterThan(html.indexOf('SITE HEADER'));
    expect(html.indexOf('<h1>')).toBeLessThan(html.indexOf('SITE FOOTER'));
    expect(html).toContain('href="https://demo.example/guides/other"');
    expect(html.indexOf('<title>')).toBeLessThan(html.indexOf('/site.css')); // at the head marker
  });

  it('falls back to the built-in layout without a usable template', () => {
    const html = renderPage(site, page, [], { template: '<html><body>broken</body></html>' });
    expect(html).toContain('<main><article class="ag-article">');
    expect(html).toContain('data-appgrowth-site="a1"');
    expect(html).not.toContain('broken');
  });

  it('adds a base href for previews and renders the index in the template', () => {
    const html = renderIndex(site, [{ slug: 'hello', title: 'Hello', metaDescription: 'D' }], { template, base: 'https://demo.example/' });
    expect(html).toContain('<base href="https://demo.example/">');
    expect(html).toContain('SITE HEADER');
    expect(html).toContain('<ul class="ag-list">');
  });
});
