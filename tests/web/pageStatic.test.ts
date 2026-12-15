import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { Model } from '../../src/shared/model.ts';
import { StaticRender } from '../../src/web/docs/embeds/EmbedView.tsx';
import { blockHtml, PageStatic } from '../../src/web/docs/PageStatic.tsx';
import { useStore } from '../../src/web/state/store.ts';

vi.mock('../../src/web/api.ts', () => ({ ApiError: class extends Error {}, api: {} }));
// DOMPurify needs a DOM; what it removes is not what these tests are about.
vi.mock('dompurify', () => ({ default: { sanitize: (html: string) => html } }));
// A server render reads a zustand store's initial state; this render reads the state the test sets.
vi.mock('../../src/web/state/store.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/web/state/store.ts')>();
  const read = <T,>(selector: (s: ReturnType<typeof actual.useStore.getState>) => T) => selector(actual.useStore.getState());
  return { ...actual, useStore: Object.assign(read, actual.useStore) };
});
// The theme module touches the document when loaded; exports are light whatever the theme.
vi.mock('../../src/web/lib/theme.ts', () => ({ useTheme: () => 'light', toggleTheme: () => undefined }));

const model = Model.parse({
  elements: [
    { id: 'api', kind: 'service', name: 'Order API' },
    { id: 'db', kind: 'store', name: 'Orders DB' },
    { id: 'order', kind: 'schema', name: 'Order', fields: [{ name: 'id', type: 'uuid' }] },
    ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ id: `s${n}`, kind: 'service', name: `Service ${n}` })),
  ],
  flows: [
    { id: 'buy', name: 'Buy', steps: [{ from: 'api', to: 'db', label: 'store order', schemaIds: ['order'] }] },
    { id: 'wide', name: 'Wide', steps: [1, 2, 3, 4, 5, 6, 7].map((n) => ({ from: `s${n}`, to: `s${n + 1}`, label: 'call' })) },
  ],
  diagrams: [{ id: 'overview', name: 'Overview', shapes: [{ id: 'a', text: 'Shop', x: 0, y: 0, w: 120, h: 60 }, { id: 'b', link: { type: 'element', id: 'api' }, x: 200, y: 0, w: 120, h: 60 }], connectors: [{ id: 'c', from: 'a', to: 'b' }] }],
  documents: [
    {
      id: 'guide',
      name: 'Guide',
      blocks: [
        { id: 'b-1', md: 'The [order API](archweave:element/api), [the flow](archweave:doc/guide#b-4), [terms](archweave:doc/glossary#g-1), [gone](archweave:doc/gone) and `[x](archweave:doc/glossary)`.' },
        { id: 'b-2', embed: { item: { type: 'element', id: 'order' } } },
        { id: 'b-3', embed: { item: { type: 'diagram', id: 'overview' } } },
        { id: 'b-4', embed: { item: { type: 'flow', id: 'buy' }, view: 'sequence' } },
        { id: 'b-5', embed: { item: { type: 'flow', id: 'buy' }, view: 'steps' } },
        { id: 'b-6', md: '| A | B |\n| --- | --- |\n| 1 | 2 |' },
        { id: 'b-7', embed: { item: { type: 'flow', id: 'wide' } } },
        { id: 'b-8', embed: { item: { type: 'decision', id: 'use-postgres' } } },
        { id: 'b-9', embed: { item: { type: 'element', id: 'api' }, view: 'decisions' } },
      ],
    },
    { id: 'glossary', name: 'Glossary', blocks: [{ id: 'g-1', md: 'Words.' }] },
  ],
  decisions: [
    { id: 'use-postgres', title: 'Use Postgres for orders', status: 'decided', about: ['db'], outcome: 'Postgres, for its transactions.', author: 'human', createdAt: '2026-12-01T10:00:00Z' },
    { id: 'retry', title: 'Retry failed payments?', status: 'open', about: ['api'], author: 'agent', createdAt: '2026-12-02T10:00:00Z' },
  ],
});

/**
 * The structural promises of the HTML export that its markup carries. The CSS and fonts are added in the browser
 * (`renderStaticHtml`), which a Node test cannot run; that part was checked by opening an export from disk.
 */
describe('a page rendered for the HTML export', () => {
  useStore.setState({ model });
  const html = renderToStaticMarkup(createElement(StaticRender.Provider, { value: true }, createElement(PageStatic, { doc: model.documents[0]! })));

  it('keeps the title and optional introduction together above the body', () => {
    expect(html).not.toContain('page-summary');
    const doc = { ...model.documents[0]!, summary: 'How <orders> travel.' };
    const output = renderToStaticMarkup(createElement(PageStatic, { doc }));
    expect(output).toContain('<header class="page-head"><h1 class="page-title">Guide</h1><p class="page-summary">How &lt;orders&gt; travel.</p></header>');
  });

  it('colors known code languages and keeps code literal for every language', () => {
    const render = (lang: string) => blockHtml(['~~~' + lang, 'const label = "<button>";', '~~~'].join('\n'), () => undefined);
    expect(render('ts')).toContain('<span class="hljs-keyword">const</span>');
    expect(render('unknown')).not.toContain('hljs-');
    for (const language of ['ts', 'unknown', '']) {
      expect(render(language)).toContain('&lt;button&gt;');
      expect(render(language)).not.toContain('<button>');
    }
  });

  it('includes list results and live requirement cards, leaving out editing controls', () => {
    const updated = Model.parse({
      ...model,
      requirements: [{ id: 'r', title: 'Prevent duplicates', status: 'accepted', author: 'agent', createdAt: '2026-01-10', updatedAt: '2026-01-10' }],
      documents: [{ id: 'list', name: 'Rules', blocks: [
        { id: 'a', embed: { item: { type: 'requirements', ids: ['r'] } } },
        { id: 'b', embed: { item: { type: 'decisions', filter: { about: 'api' } } } },
        { id: 'c', embed: { item: { type: 'requirement', id: 'r' } } },
      ] }],
    });
    useStore.setState({ model: updated });
    const output = renderToStaticMarkup(createElement(PageStatic, { doc: updated.documents[0]! }));
    useStore.setState({ model });
    expect(output.match(/Prevent duplicates/g)).toHaveLength(2);
    expect(output).toContain('Retry failed payments?');
    expect(output).not.toMatch(/<button|Use Postgres for orders|Edit list/);
  });

  it('has no scripts, requests nothing, and draws pictures inline', () => {
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/\b(src|srcset|poster|xlink:href)=["']?(https?:)?\/\//i);
    expect(html).not.toMatch(/<link\b/i);
    for (const img of html.match(/<img\b[^>]*>/g) ?? []) expect(img).toMatch(/src="data:/);
    expect(html).toMatch(/<div id="b-3" class="page-static-embed">[\s\S]*?<svg /);
  });

  it('anchors every block and links pages by file, within the page by anchor, missing ones as text', () => {
    const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
    for (const id of ['b-1', 'b-2', 'b-3', 'b-4', 'b-5', 'b-6']) expect(ids).toContain(id);
    const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]!);
    expect(hrefs).toEqual(['#b-4', 'glossary.html#g-1']);
    for (const href of hrefs.filter((h) => h.startsWith('#'))) expect(ids).toContain(href.slice(1));
    expect(html).toContain('The order API, ');
    expect(html).toContain(', gone and <code>[x](archweave:doc/glossary)</code>');
    expect(html).toMatch(/<table>\s*<thead>/);
  });

  it('shows a decision as a card and the decisions about an element as a table, without controls', () => {
    const card = html.slice(html.indexOf('id="b-8"'), html.indexOf('id="b-9"'));
    expect(card).toContain('Use Postgres for orders');
    expect(card).toContain('Decided');
    expect(card).toContain('About Orders DB');
    expect(card).toContain('Postgres, for its transactions.');
    const list = html.slice(html.indexOf('id="b-9"'));
    expect(list).toContain('Retry failed payments?');
    expect(list).toContain('Open');
    expect(list).not.toContain('Use Postgres for orders');
    expect(html.slice(html.indexOf('id="b-8"'))).not.toMatch(/<button/);
  });

  it('lets the export pick another zoom for a wide sequence on screen', () => {
    // Fitted to the column as rendered (for paper); the exported page's CSS reads --fit to floor it on screen.
    const zooms = [...html.matchAll(/class="seq" style="([^"]*)"/g)].map((m) => m[1]!);
    expect(zooms).toHaveLength(2);
    expect(zooms[0]).not.toContain('zoom');
    expect(zooms[1]).toMatch(/zoom:0\.\d+;--fit:0\.\d+/);
  });
});
