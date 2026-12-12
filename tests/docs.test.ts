import { describe, expect, it } from 'vitest';
import { embedMarkdown, relationRows } from '../src/shared/documents/embedMarkdown.ts';
import { embedViews, resolveView } from '../src/shared/documents/embeds.ts';
import { pageMarkdown, resolveLinks } from '../src/shared/documents/pageExport.ts';
import { describeRef, formatLink, formatRef, missingText, parseLink, parseRef } from '../src/shared/documents/refs.ts';
import { Model } from '../src/shared/model.ts';

const model = Model.parse({
  name: 'Shop',
  elements: [
    { id: 'customer', kind: 'actor', name: 'Customer' },
    { id: 'api', kind: 'service', name: 'Order API', summary: 'Takes orders.', technology: 'Node', description: 'Runs **checkout**.' },
    { id: 'checkout', kind: 'component', name: 'Checkout', parentId: 'api', summary: 'Turns carts into orders.' },
    { id: 'billing', kind: 'component', name: 'Billing', parentId: 'api', status: 'planned' },
    { id: 'order', kind: 'data', name: 'Order', parentId: 'api', format: 'json', fields: [{ name: 'id', type: 'uuid' }, { name: 'items', type: 'Item[]', ref: 'item', optional: true }], example: '{"id": "1"}' },
    { id: 'item', kind: 'data', name: 'Item', fields: [{ name: 'sku', type: 'string | null' }] },
  ],
  relations: [
    { id: 'customer-uses-api', from: 'customer', to: 'api', label: 'buys' },
    { id: 'checkout-calls-billing', from: 'checkout', to: 'billing', kind: 'calls', technology: 'gRPC', dataIds: ['order'] },
  ],
  flows: [
    { id: 'place-order', name: 'Place order', steps: [{ from: 'customer', to: 'api', label: 'POST /orders', dataIds: ['order'] }, { from: 'api', to: 'checkout', label: 'check out', description: 'validates' }] },
    { id: 'empty', name: 'Empty' },
  ],
  diagrams: [{ id: 'overview', name: 'Overview [draft]', shapes: [{ id: 'a', text: 'Shop', x: 0, y: 0, w: 120, h: 60 }, { id: 'b', link: { type: 'element', id: 'api' }, x: 200, y: 0, w: 120, h: 60 }], connectors: [{ id: 'c', from: 'a', to: 'b' }] }],
});

describe('item references', () => {
  it('round-trips through the URI form, encoding the id', () => {
    const ref = { type: 'doc' as const, id: 'guides/getting started.md' };
    expect(formatRef(ref)).toBe('archweave:doc/guides%2Fgetting%20started.md');
    expect(parseRef(formatRef(ref))).toEqual(ref);
    expect(parseRef('archweave:flow/place-order')).toEqual({ type: 'flow', id: 'place-order' });
  });

  it('reads and writes links to a block of a page; only page links keep a block', () => {
    const link = { ref: { type: 'doc' as const, id: 'checkout guide' }, block: 'b-k3f9x2' };
    expect(formatLink(link)).toBe('archweave:doc/checkout%20guide#b-k3f9x2');
    expect(parseLink(formatLink(link))).toEqual(link);
    expect(parseLink('archweave:doc/guide')).toEqual({ ref: { type: 'doc', id: 'guide' } });
    expect(parseLink('archweave:flow/buy#b-1')).toEqual({ ref: { type: 'flow', id: 'buy' } });
    expect(parseLink('https://example.com#top')).toBeUndefined();
  });

  it('refuses anything that is not a reference', () => {
    for (const uri of ['https://example.com', 'archweave:widget/x', 'archweave:flow/', 'archweave:flow', 'archweave:element/%E0%A4%A', 'element/api']) expect(parseRef(uri)).toBeUndefined();
  });

  it('describes items by their current name and a short kind word', () => {
    expect(describeRef(model, { type: 'element', id: 'api' })).toEqual({ exists: true, name: 'Order API', label: 'service' });
    expect(describeRef(model, { type: 'element', id: 'order' })).toEqual({ exists: true, name: 'Order', label: 'data' });
    expect(describeRef(model, { type: 'relation', id: 'customer-uses-api' }).name).toBe('buys');
    expect(describeRef(model, { type: 'relation', id: 'checkout-calls-billing' }).name).toBe('Checkout → Billing');
    expect(describeRef(model, { type: 'flow', id: 'place-order' })).toEqual({ exists: true, name: 'Place order', label: 'flow' });
    expect(describeRef(model, { type: 'diagram', id: 'overview' }).label).toBe('diagram');
    expect(describeRef(model, { type: 'flow', id: 'gone' })).toEqual({ exists: false, name: 'gone', label: 'flow' });
  });

  it('asks the concept for documents', () => {
    expect(describeRef(model, { type: 'doc', id: 'a.md' })).toEqual({ exists: false, name: 'a.md', label: 'doc' });
    expect(describeRef(model, { type: 'doc', id: 'a.md' }, (id) => (id === 'a.md' ? { name: 'Guide' } : undefined))).toEqual({ exists: true, name: 'Guide', label: 'doc' });
    expect(missingText({ type: 'doc', id: 'a.md' })).toBe('This document no longer exists');
  });
});

describe('embed views', () => {
  const ids = (ref: Parameters<typeof embedViews>[1]) => embedViews(model, ref).map((v) => v.id);

  it('offers the views that fit the item, default first', () => {
    expect(ids({ type: 'diagram', id: 'overview' })).toEqual(['image']);
    expect(ids({ type: 'flow', id: 'place-order' })).toEqual(['sequence', 'steps']);
    expect(ids({ type: 'element', id: 'order' })).toEqual(['fields', 'example', 'card', 'decisions']);
    expect(ids({ type: 'element', id: 'api' })).toEqual(['card', 'children', 'relations', 'decisions']);
    expect(ids({ type: 'relation', id: 'customer-uses-api' })).toEqual(['card']);
  });

  it('offers nothing for missing items and documents', () => {
    expect(ids({ type: 'element', id: 'gone' })).toEqual([]);
    expect(ids({ type: 'doc', id: 'a.md' })).toEqual([]);
  });

  it('falls back to the default when the stored view no longer fits', () => {
    expect(resolveView(model, { type: 'element', id: 'order' }, 'example')).toBe('example');
    expect(resolveView(model, { type: 'element', id: 'api' }, 'example')).toBe('card');
    expect(resolveView(model, { type: 'flow', id: 'place-order' }, undefined)).toBe('sequence');
    expect(resolveView(model, { type: 'flow', id: 'gone' }, 'steps')).toBeUndefined();
  });
});

describe('embedMarkdown', () => {
  it('writes a diagram as an SVG file beside the document', () => {
    const { markdown, assets } = embedMarkdown(model, { type: 'diagram', id: 'overview' }, 'image');
    expect(markdown).toBe('![Overview \\[draft\\]](assets/overview.svg)');
    expect(Object.keys(assets)).toEqual(['assets/overview.svg']);
    const svg = assets['assets/overview.svg']!;
    expect(svg).toMatch(/^<svg /);
    expect(svg).toContain('fill="#ffffff"');
    // The linked shape shows the element's live name.
    expect(svg).toContain('Order API');
    expect(embedMarkdown(model, { type: 'diagram', id: 'overview' }, 'image', { assetPath: (d) => `img/${d.id}.svg` }).markdown).toBe('![Overview \\[draft\\]](img/overview.svg)');
  });

  it('writes a flow as a Mermaid sequence or a numbered list', () => {
    const sequence = embedMarkdown(model, { type: 'flow', id: 'place-order' }, 'sequence').markdown;
    expect(sequence).toContain('```mermaid\nsequenceDiagram\n  actor p0 as Customer\n  participant p1 as Order API');
    expect(sequence).toContain('p0->>p1: POST /orders [Order]');
    expect(embedMarkdown(model, { type: 'flow', id: 'place-order' }, 'steps').markdown).toBe(
      '1. **Customer → Order API**: POST /orders (data: Order)\n2. **Order API → Checkout**: check out — validates',
    );
    expect(embedMarkdown(model, { type: 'flow', id: 'empty' }, 'sequence').markdown).toBe('_No steps yet._');
  });

  it('writes data structures as tables and fenced examples', () => {
    expect(embedMarkdown(model, { type: 'element', id: 'order' }, 'fields').markdown).toBe(
      '| Field | Type | Description |\n| --- | --- | --- |\n| id | `uuid` |  |\n| items (optional) | `Item[]` → Item |  |',
    );
    expect(embedMarkdown(model, { type: 'element', id: 'item' }, 'fields').markdown).toContain('`string \\| null`');
    expect(embedMarkdown(model, { type: 'element', id: 'order' }, 'example').markdown).toBe('```json\n{"id": "1"}\n```');
    expect(embedMarkdown(model, { type: 'element', id: 'item' }, 'example').markdown).toBe('_No example yet._');
    const card = embedMarkdown(model, { type: 'element', id: 'order' }, 'card').markdown;
    expect(card).toMatch(/^`json` · defined in Order API\n\n\| Field/);
    expect(card).toContain('```json');
    expect(card).not.toMatch(/^#/m);
  });

  it('writes elements as a card, their children and their relations', () => {
    expect(embedMarkdown(model, { type: 'element', id: 'api' }, 'card').markdown).toBe('Service · Node\n\nTakes orders.\n\nRuns **checkout**.');
    expect(embedMarkdown(model, { type: 'element', id: 'api' }, 'children').markdown).toBe(
      '| Name | Kind | Summary |\n| --- | --- | --- |\n| Checkout | Component | Turns carts into orders. |\n| Billing | Component |  |\n| Order | Data structure |  |',
    );
    expect(embedMarkdown(model, { type: 'element', id: 'checkout' }, 'children').markdown).toBe('_Checkout contains nothing yet._');
    expect(embedMarkdown(model, { type: 'element', id: 'api' }, 'relations').markdown).toBe('| Direction | Element | Relation |\n| --- | --- | --- |\n| In | Customer | uses · buys |');
    expect(relationRows(model, model.elements.find((e) => e.id === 'checkout')!).map((r) => [r.out, r.other.id, r.text])).toEqual([[true, 'billing', 'calls']]);
  });

  it('writes a relation as a card', () => {
    expect(embedMarkdown(model, { type: 'relation', id: 'checkout-calls-billing' }).markdown).toBe('**Checkout → Billing**\n\ncalls · gRPC\n\nData: Order.');
  });

  it('keeps a missing item visible as a sentence', () => {
    expect(embedMarkdown(model, { type: 'flow', id: 'gone' }, 'steps')).toEqual({ markdown: '_This flow no longer exists._', assets: {} });
  });
});

describe('resolving links for readers outside ArchWeave', () => {
  const href = (id: string, block?: string) => `${id}.md${block ? `#${block}` : ''}`;
  const code = '[x](archweave:element/y) and archweave:doc/z';

  it('rewrites real links only, never text inside code', () => {
    expect(resolveLinks(`A \`${code}\` span, then [x](archweave:element/y) and [z](archweave:doc/z#b-1).`, href)).toBe(
      `A \`${code}\` span, then x and [z](z.md#b-1).`,
    );
    expect(resolveLinks(`\`\`\`md\n${code}\n\`\`\``, href)).toBe(`\`\`\`md\n${code}\n\`\`\``);
    expect(resolveLinks(`    ${code}`, href)).toBe(`    ${code}`);
    expect(resolveLinks(`- item\n\n      ${code}\n- [x](archweave:element/y)`, href)).toBe(`- item\n\n      ${code}\n- x`);
    expect(resolveLinks(`> quoted \`${code}\`\n> [a\n> b](archweave:doc/z)`, href)).toBe(`> quoted \`${code}\`\n> [a\n> b](z.md)`);
    expect(resolveLinks('An escaped \\[x](archweave:element/y) stays.', href)).toBe('An escaped \\[x](archweave:element/y) stays.');
  });

  it('turns a page link the caller refuses into text and leaves tables intact', () => {
    expect(resolveLinks('See [the page](archweave:doc/gone).', () => undefined)).toBe('See the page.');
    expect(resolveLinks('| A | B |\n| :-- | --: |\n| [x](archweave:element/y) | `[x](archweave:doc/z)` \\| more |', href)).toBe(
      '| A | B |\n| :-- | --: |\n| x | `[x](archweave:doc/z)` \\| more |',
    );
  });

  it('writes an anchor before a block only when a page links to it', () => {
    const pages = Model.parse({
      documents: [
        { id: 'a', name: 'A', blocks: [{ id: 'b-1', md: 'Jump to [the table](archweave:doc/a#b-2); `[not a link](archweave:doc/a#b-3)`.' }, { id: 'b-2', md: '| A |\n| --- |\n| 1 |' }, { id: 'b-3', md: 'Plain.' }] },
        { id: 'b', name: 'B', blocks: [{ id: 'c-1', md: 'See [A](archweave:doc/a#b-1).' }] },
      ],
    });
    const { markdown } = pageMarkdown(pages, pages.documents[0]!);
    expect(markdown).toBe('# A\n\n<a id="b-1"></a>\n\nJump to [the table](#b-2); `[not a link](archweave:doc/a#b-3)`.\n\n<a id="b-2"></a>\n\n| A |\n| --- |\n| 1 |\n\nPlain.\n');
    expect(pageMarkdown(pages, pages.documents[1]!).markdown).toBe('# B\n\nSee [A](a.md#b-1).\n');
  });
});
