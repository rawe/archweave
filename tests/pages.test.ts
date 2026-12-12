import { describe, expect, it } from 'vitest';
import {
  applyDocumentPatch,
  blocksFromMarkdown,
  childPages,
  documentBody,
  documentMentions,
  embedLine,
  headingOutline,
  mentionIndex,
  movePage,
  parseEmbedLine,
  splitMarkdown,
} from '../src/shared/documents/pages.ts';
import { Document, Model, type DocumentPatch } from '../src/shared/model.ts';
import { pageMarkdown } from '../src/shared/documents/pageExport.ts';
import { docContext } from '../src/server/docViews.ts';
import { Store } from '../src/server/store.ts';

const doc = Document.parse({
  id: 'guide',
  name: 'Guide',
  blocks: [
    { id: 'b-head', md: '# Checkout' },
    { id: 'b-text', md: 'The order service saves the order. Then the order service answers.' },
    { id: 'b-list', md: '- one\n- two' },
    { id: 'b-flow', embed: { item: { type: 'flow', id: 'buy' }, view: 'steps' } },
  ],
});

let n = 0;
const ids = () => `b-n${++n}`;
const apply = (patch: Omit<DocumentPatch, 'id'>) => applyDocumentPatch(doc, patch, { id: 'guide', newId: ids });
const embedId = (block: Document['blocks'][number]) => block.embed && 'id' in block.embed.item ? block.embed.item.id : undefined;
const texts = (d: Document | undefined) => d?.blocks.map((b) => b.md ?? `[${embedId(b)}]`);

describe('splitting Markdown into blocks', () => {
  it('makes one block per top-level node, a whole list being one', () => {
    expect(splitMarkdown('# Title\nIntro text\n\n- a\n- b\n\n  more\n- c\n\n> quote\n\n```ts\ncode\n\nmore\n```\n\n---\n\n| a | b |\n| - | - |\n| 1 | 2 |')).toEqual([
      '# Title',
      'Intro text',
      '- a\n- b\n\n  more\n- c',
      '> quote',
      '```ts\ncode\n\nmore\n```',
      '---',
      '| a | b |\n| - | - |\n| 1 | 2 |',
    ]);
  });

  it('reads and writes embeds as image lines with an ArchWeave target', () => {
    const embed = { item: { type: 'flow' as const, id: 'checkout' }, view: 'steps', caption: 'The [main] path' };
    expect(embedLine(embed)).toBe('![The \\[main\\] path](archweave:flow/checkout?view=steps)');
    expect(parseEmbedLine(embedLine(embed))).toEqual(embed);
    expect(parseEmbedLine('![](archweave:diagram/map)')).toEqual({ item: { type: 'diagram', id: 'map' } });
    expect(parseEmbedLine('![x](https://example.com/a.png)')).toBeUndefined();
    expect(parseEmbedLine('See ![x](archweave:diagram/map)')).toBeUndefined();
  });

  it('keeps the ids and sources of blocks whose text is unchanged', () => {
    const before = [
      { id: 'b-a', md: 'Alpha.', sources: [{ type: 'element' as const, id: 'api' }] },
      { id: 'b-b', md: 'Beta.' },
    ];
    const after = blocksFromMarkdown('New first.\n\nBeta.\n\nAlpha.\n\n![](archweave:flow/buy)', before, ids);
    expect(after.map((b) => b.id)).toEqual([expect.stringMatching(/^b-n/), 'b-b', 'b-a', expect.stringMatching(/^b-n/)]);
    expect(after[2]!.sources).toEqual([{ type: 'element', id: 'api' }]);
    expect(after[3]!.embed).toEqual({ item: { type: 'flow', id: 'buy' } });
  });

  it('gives the body back as Markdown, embeds as lines', () => {
    expect(documentBody(doc)).toBe('# Checkout\n\nThe order service saves the order. Then the order service answers.\n\n- one\n- two\n\n![](archweave:flow/buy?view=steps)');
    expect(headingOutline(doc)).toEqual([{ level: 1, text: 'Checkout', blockId: 'b-head' }]);
  });
});

describe('applyDocumentPatch', () => {
  it('creates a document from Markdown and needs a name for it', () => {
    expect(applyDocumentPatch(undefined, { markdown: 'x' }, { id: 'new' }).errors[0]).toMatch(/needs `name`/);
    const { document } = applyDocumentPatch(undefined, { name: 'New', markdown: '# New\n\nText.' }, { id: 'new', newId: ids });
    expect(texts(document)).toEqual(['# New', 'Text.']);
    expect(document!.summary).toBe('');
  });

  it('applies removals, sets, replacements, inserts and moves in that order', () => {
    const { document, errors } = apply({
      removeBlocks: ['b-list'],
      setBlocks: [{ id: 'b-head', md: '# Paying' }],
      replaceText: [{ block: 'b-head', find: 'Paying', replace: 'Checkout and paying' }],
      insertBlocks: [{ after: 'b-head', blocks: [{ id: 'b-x', md: 'Inserted.' }] }, { blocks: [{ md: 'At the end.' }] }, { after: null, blocks: [{ md: 'At the start.' }] }],
      moveBlocks: [{ id: 'b-flow', after: 'b-x' }],
    });
    expect(errors).toEqual([]);
    expect(texts(document)).toEqual(['At the start.', '# Checkout and paying', 'Inserted.', '[buy]', 'The order service saves the order. Then the order service answers.', 'At the end.']);
  });

  it('turns a text block into an embed and back, keeping its sources', () => {
    const sourced = { ...doc, blocks: [{ id: 'b-a', md: 'A', sources: [{ type: 'element' as const, id: 'api' }] }] };
    const { document } = applyDocumentPatch(sourced, { setBlocks: [{ id: 'b-a', embed: { item: { type: 'diagram', id: 'map' } } }] }, { id: 'guide' });
    expect(document!.blocks[0]).toEqual({ id: 'b-a', embed: { item: { type: 'diagram', id: 'map' } }, sources: [{ type: 'element', id: 'api' }] });
    expect(applyDocumentPatch(document, { setBlocks: [{ id: 'b-a', md: 'Back' }] }, { id: 'guide' }).document!.blocks[0]).toEqual({ id: 'b-a', md: 'Back', sources: [{ type: 'element', id: 'api' }] });
  });

  it('splits a block that comes out holding several Markdown blocks; the first part keeps the id', () => {
    const { document } = apply({ setBlocks: [{ id: 'b-head', md: '# One\n\nTwo.\n\n![](archweave:diagram/map)' }] });
    expect(document!.blocks.slice(0, 3).map((b) => [b.id, b.md ?? embedId(b)])).toEqual([
      ['b-head', '# One'],
      [expect.stringMatching(/^b-n/), 'Two.'],
      [expect.stringMatching(/^b-n/), 'map'],
    ]);
  });

  it('keeps trailing spaces of a block being typed', () => {
    expect(apply({ setBlocks: [{ id: 'b-head', md: '# Checkout ' }] }).document!.blocks[0]!.md).toBe('# Checkout ');
  });

  it('removes a block given with `expect` only while it reads as expected', () => {
    expect(texts(apply({ removeBlocks: [{ id: 'b-list', expect: '- one\n- two' }, 'b-head'] }).document)).toEqual(['The order service saves the order. Then the order service answers.', '[buy]']);
    // An embed reads as its embed line, so a changed view or caption is not removed unseen.
    expect(apply({ removeBlocks: [{ id: 'b-flow', expect: '![](archweave:flow/buy?view=steps)' }] }).errors).toEqual([]);
    expect(apply({ removeBlocks: [{ id: 'b-flow', expect: '![](archweave:flow/buy)' }] }).errors).toEqual([
      'document `guide` block `b-flow`: it changed since it was read (`expect` does not match). Nothing was applied. The block reads now:\n    ![](archweave:flow/buy?view=steps)',
    ]);
    const { document, errors } = apply({ removeBlocks: [{ id: 'b-list', expect: '- one' }], setBlocks: [{ id: 'b-head', md: '# Paying' }] });
    expect(document).toBeUndefined();
    expect(errors).toEqual(['document `guide` block `b-list`: it changed since it was read (`expect` does not match). Nothing was applied. The block reads now:\n    - one\n    - two']);
  });

  it('refuses unknown blocks, taken ids and blocks that are both text and embed', () => {
    const { errors, document } = apply({
      removeBlocks: ['b-nope'],
      insertBlocks: [{ after: 'b-gone', blocks: [{ md: 'x' }] }, { blocks: [{ id: 'b-text', md: 'dup' }] }],
      setBlocks: [{ id: 'b-head', md: 'x', embed: { item: { type: 'diagram', id: 'map' } } }],
    });
    expect(document).toBeUndefined();
    expect(errors).toEqual([
      expect.stringMatching(/removeBlocks: there is no block `b-nope`\. Blocks: `b-head`, `b-text`, `b-list`, `b-flow`\./),
      expect.stringMatching(/block `b-head`: give `md` or `embed`, not both/),
      expect.stringMatching(/insertBlocks\[0\]\.after: there is no block `b-gone`/),
      expect.stringMatching(/block id `b-text` is taken/),
    ]);
  });
});

describe('the conflict rules', () => {
  it('replaceText: a unique match is replaced, nothing else changes', () => {
    const { document } = apply({ replaceText: [{ block: 'b-text', find: 'saves the order', replace: 'stores it' }] });
    expect(document!.blocks[1]!.md).toBe('The order service stores it. Then the order service answers.');
    expect(document!.blocks.filter((b, i) => b !== document!.blocks[1]).map((b) => b.id)).toEqual(['b-head', 'b-list', 'b-flow']);
    expect(texts(document)!.filter((_, i) => i !== 1)).toEqual(texts(doc)!.filter((_, i) => i !== 1));
  });

  it('replaceText: not found is an error that carries the current block', () => {
    const { errors, document } = apply({ replaceText: [{ block: 'b-text', find: 'saves an order', replace: 'x' }] });
    expect(document).toBeUndefined();
    expect(errors).toEqual(['document `guide` block `b-text`: `find` does not occur in the block. Nothing was applied. The block reads now:\n    The order service saves the order. Then the order service answers.']);
  });

  it('replaceText: found twice without occurrence is an error with the count', () => {
    const { errors } = apply({ replaceText: [{ block: 'b-text', find: 'order service', replace: 'it' }] });
    expect(errors[0]).toMatch(/^document `guide` block `b-text`: `find` occurs 2 times in the block; give `occurrence` \(1 to 2\) to pick one\. Nothing was applied\. The block reads now:\n    The order service saves/);
  });

  it('replaceText: occurrence picks the right match, and one past the count is an error', () => {
    const second = apply({ replaceText: [{ block: 'b-text', find: 'order service', replace: 'billing service', occurrence: 2 }] });
    expect(second.document!.blocks[1]!.md).toBe('The order service saves the order. Then the billing service answers.');
    const first = apply({ replaceText: [{ block: 'b-text', find: 'order service', replace: 'billing service', occurrence: 1 }] });
    expect(first.document!.blocks[1]!.md).toBe('The billing service saves the order. Then the order service answers.');
    expect(apply({ replaceText: [{ block: 'b-text', find: 'order service', replace: 'x', occurrence: 3 }] }).errors[0]).toMatch(/`occurrence` 3 asked for, but `find` occurs 2 times\. Nothing was applied\. The block reads now:\n    The order service/);
  });

  it('replaceText: never matches near text, never works on embeds', () => {
    expect(apply({ replaceText: [{ block: 'b-text', find: 'the Order Service saves', replace: 'x' }] }).errors[0]).toMatch(/does not occur/);
    expect(apply({ replaceText: [{ block: 'b-text', find: 'order  service', replace: 'x' }] }).errors[0]).toMatch(/does not occur/);
    expect(apply({ replaceText: [{ block: 'b-flow', find: 'x', replace: 'y' }] }).errors[0]).toMatch(/this block is an embed/);
  });

  it('replaceText: with expect, a block that changed since it was read is not touched', () => {
    // The human selected the second "order service"; someone added a third before it since.
    const read = doc.blocks[1]!.md!;
    const changed = applyDocumentPatch(doc, { replaceText: [{ block: 'b-text', find: 'Then', replace: 'Then the order service logs. Then' }] }, { id: 'guide' }).document!;
    const late = applyDocumentPatch(changed, { replaceText: [{ block: 'b-text', find: 'order service', replace: 'billing service', occurrence: 2, expect: read }] }, { id: 'guide' });
    expect(late.errors[0]).toMatch(/it changed since it was read \(`expect` does not match\)\. Nothing was applied\. The block reads now:\n    The order service saves the order\. Then the order service logs\./);
    expect(apply({ replaceText: [{ block: 'b-text', find: 'order service', replace: 'billing service', occurrence: 2, expect: read }] }).errors).toEqual([]);
  });

  it('expect: a set applies only when the block still reads as the writer read it', () => {
    expect(apply({ setBlocks: [{ id: 'b-head', md: '# Paying', expect: '# Checkout' }] }).document!.blocks[0]!.md).toBe('# Paying');
    expect(apply({ setBlocks: [{ id: 'b-head', md: '# Paying', expect: '# Check out' }] }).errors).toEqual([
      'document `guide` block `b-head`: it changed since it was read (`expect` does not match). Nothing was applied. The block reads now:\n    # Checkout',
    ]);
    expect(apply({ setBlocks: [{ id: 'b-flow', embed: { item: { type: 'flow', id: 'buy' } }, expect: '' }] }).errors).toEqual([]);
  });

  it('one failing entry rejects the whole change set in the store, and the error reaches the caller', () => {
    const store = new Store({ model: { documents: [doc] } });
    expect(() =>
      store.apply(
        {
          documents: [
            {
              id: 'guide',
              setBlocks: [{ id: 'b-head', md: '# Changed' }],
              replaceText: [{ block: 'b-text', find: 'order service', replace: 'it' }],
            },
          ],
        },
        'agent',
      ),
    ).toThrow(/occurs 2 times/);
    expect(store.snapshot().model.documents[0]).toEqual(doc);
    expect(store.currentRevision).toBe(0);
  });
});

describe('moving pages in the tree', () => {
  const pages = (...list: { id: string; parent?: string; order?: number }[]) => list.map((d) => Document.parse({ name: d.id.toUpperCase(), ...d }));
  const ordered = pages({ id: 'a', order: 1 }, { id: 'b', order: 2 }, { id: 'c', order: 3 });
  /** The tree after the patches, as "id" or "parent/id" in page order. */
  const treeAfter = (documents: Document[], patches: DocumentPatch[] | undefined) => {
    const next = documents.map((d) => {
      const patch = patches?.find((p) => p.id === d.id);
      return patch ? applyDocumentPatch(d, patch, { id: d.id }).document! : d;
    });
    const walk = (parent: string | undefined): string[] => childPages(next, parent).flatMap((d) => [parent ? `${parent}/${d.id}` : d.id, ...walk(d.id)]);
    return walk(undefined);
  };

  it('places a page before or after a sibling at the midpoint of the neighbours, rewriting only that page', () => {
    expect(movePage(ordered, 'c', { target: 'b', place: 'before' })).toEqual([{ id: 'c', order: 1.5 }]);
    expect(movePage(ordered, 'a', { target: 'b', place: 'after' })).toEqual([{ id: 'a', order: 2.5 }]);
    expect(movePage(ordered, 'c', { target: 'a', place: 'before' })).toEqual([{ id: 'c', order: 0 }]);
    expect(movePage(ordered, 'a', { target: 'c', place: 'after' })).toEqual([{ id: 'a', order: 4 }]);
  });

  it('does nothing when the page already sits there', () => {
    expect(movePage(ordered, 'b', { target: 'a', place: 'after' })).toEqual([]);
    expect(movePage(ordered, 'b', { target: 'c', place: 'before' })).toEqual([]);
  });

  it('nests a page as the last child of the target', () => {
    const documents = [...ordered, ...pages({ id: 'x', parent: 'a', order: 5 })];
    expect(movePage(documents, 'c', { target: 'a', place: 'inside' })).toEqual([{ id: 'c', parent: 'a', order: 6 }]);
    expect(movePage(ordered, 'c', { target: 'b', place: 'inside' })).toEqual([{ id: 'c', parent: 'b', order: 1 }]);
    expect(treeAfter(documents, movePage(documents, 'c', { target: 'a', place: 'inside' }))).toEqual(['a', 'a/x', 'a/c', 'b']);
  });

  it('moves a page to another parent, and back to the top level', () => {
    const documents = [...ordered, ...pages({ id: 'x', parent: 'a', order: 1 }, { id: 'y', parent: 'b', order: 1 }, { id: 'z', parent: 'b', order: 2 })];
    expect(movePage(documents, 'x', { target: 'z', place: 'before' })).toEqual([{ id: 'x', parent: 'b', order: 1.5 }]);
    expect(movePage(documents, 'x', { target: 'a', place: 'after' })).toEqual([{ id: 'x', parent: null, order: 1.5 }]);
    expect(treeAfter(documents, movePage(documents, 'x', { target: 'a', place: 'after' }))).toEqual(['a', 'x', 'b', 'b/y', 'b/z', 'c']);
  });

  it('numbers unordered siblings (sorted by name) only up to the moved page on the first manual ordering', () => {
    const documents = pages({ id: 'c' }, { id: 'a' }, { id: 'b' });
    expect(movePage(documents, 'c', { target: 'a', place: 'before' })).toEqual([{ id: 'c', order: 1 }]);
    expect(movePage(documents, 'a', { target: 'b', place: 'after' })).toEqual([
      { id: 'b', order: 1 },
      { id: 'a', order: 2 },
    ]);
    expect(movePage(documents, 'a', { target: 'c', place: 'after' })).toEqual([
      { id: 'b', order: 1 },
      { id: 'c', order: 2 },
      { id: 'a', order: 3 },
    ]);
    expect(treeAfter(documents, movePage(documents, 'a', { target: 'b', place: 'after' }))).toEqual(['b', 'a', 'c']);
    const mixed = pages({ id: 'a', order: 1 }, { id: 'b' }, { id: 'c' }, { id: 'd' });
    expect(movePage(mixed, 'b', { target: 'c', place: 'after' })).toEqual([
      { id: 'c', order: 2 },
      { id: 'b', order: 3 },
    ]);
    expect(treeAfter(mixed, movePage(mixed, 'b', { target: 'c', place: 'after' }))).toEqual(['a', 'c', 'b', 'd']);
  });

  it('numbers the ordered siblings afresh when there is no room between the neighbours', () => {
    const documents = pages({ id: 'a', order: 1 }, { id: 'b', order: 1 }, { id: 'c', order: 2 }, { id: 'd' });
    // a and b share order 1; numbering a, c, b as 1, 2, 3 only changes b.
    expect(movePage(documents, 'c', { target: 'b', place: 'before' })).toEqual([{ id: 'b', order: 3 }]);
    expect(treeAfter(documents, movePage(documents, 'c', { target: 'b', place: 'before' }))).toEqual(['a', 'c', 'b', 'd']);
    const tight = pages({ id: 'a', order: 1 }, { id: 'b', order: 1 + 1 / 2048 }, { id: 'c', order: 5 });
    expect(movePage(tight, 'c', { target: 'b', place: 'before' })).toEqual([
      { id: 'c', order: 2 },
      { id: 'b', order: 3 },
    ]);
  });

  it('refuses a drop onto the page itself or into its own subtree', () => {
    const documents = [...ordered, ...pages({ id: 'x', parent: 'a', order: 1 }, { id: 'y', parent: 'x', order: 1 })];
    expect(movePage(documents, 'a', { target: 'a', place: 'inside' })).toBeUndefined();
    expect(movePage(documents, 'a', { target: 'a', place: 'before' })).toBeUndefined();
    expect(movePage(documents, 'a', { target: 'x', place: 'after' })).toBeUndefined();
    expect(movePage(documents, 'a', { target: 'y', place: 'inside' })).toBeUndefined();
    expect(movePage(documents, 'y', { target: 'a', place: 'before' })).toEqual([{ id: 'y', parent: null, order: 0 }]);
    expect(movePage(documents, 'a', { target: 'missing', place: 'inside' })).toBeUndefined();
  });
});

describe('documents in the store', () => {
  it('creates, journals, undoes and removes documents; children move up to the removed page’s parent', () => {
    const store = new Store();
    const created = store.apply({ documents: [{ name: 'Checkout overview', markdown: '# Checkout\n\nText.' }, { id: 'a', name: 'A' }] }, 'agent');
    expect(created.created.documents).toEqual(['checkout-overview', 'a']);
    store.apply({ documents: [{ id: 'b', name: 'B', parent: 'a' }, { id: 'c', name: 'C', parent: 'b', order: 2 }] }, 'human');
    expect(store.journal().at(-1)?.summary).toBe('Added 2 documents');
    store.apply({ documents: [{ id: 'checkout-overview', setBlocks: [{ id: store.snapshot().model.documents[0]!.blocks[1]!.id, md: 'Better text.' }] }] }, 'human');
    expect(store.journal().at(-1)?.summary).toBe('Edited Checkout overview: text');
    store.undo();
    expect(store.snapshot().model.documents[0]!.blocks[1]!.md).toBe('Text.');
    const removed = store.apply({ remove: { documents: ['b'] } }, 'human');
    expect(removed.updated.documents).toEqual(['c']);
    expect(store.snapshot().model.documents.find((d) => d.id === 'c')?.parent).toBe('a');
    expect(childPages(store.snapshot().model.documents, undefined).map((d) => d.id)).toEqual(['a', 'checkout-overview']);
  });

  it('refuses unknown parents and cycles', () => {
    const store = new Store({ model: { documents: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B', parent: 'a' }] } });
    expect(() => store.apply({ documents: [{ id: 'a', parent: 'nowhere' }] }, 'human')).toThrow(/unknown parent `nowhere`/);
    expect(() => store.apply({ documents: [{ id: 'a', parent: 'b' }] }, 'human')).toThrow(/page cycle/);
  });

  it('applies a page move through the store', () => {
    const store = new Store({ model: { documents: [{ id: 'a', name: 'A', order: 1 }, { id: 'b', name: 'B', order: 2 }, { id: 'c', name: 'C', order: 3 }] } });
    const tree = () => childPages(store.snapshot().model.documents, undefined).map((d) => d.id);
    store.apply({ documents: movePage(store.snapshot().model.documents, 'c', { target: 'a', place: 'before' }) }, 'human');
    expect(tree()).toEqual(['c', 'a', 'b']);
    store.apply({ documents: movePage(store.snapshot().model.documents, 'c', { target: 'b', place: 'inside' }) }, 'human');
    expect(tree()).toEqual(['a', 'b']);
    expect(childPages(store.snapshot().model.documents, 'b').map((d) => d.id)).toEqual(['c']);
  });

  it('keeps links and embeds whose targets are removed', () => {
    const store = new Store({
      model: {
        elements: [{ id: 'api', kind: 'service', name: 'API' }],
        documents: [{ id: 'a', name: 'A', blocks: [{ id: 'b-1', md: 'See [API](archweave:element/api).' }, { id: 'b-2', embed: { item: { type: 'element', id: 'api' } } }] }],
      },
    });
    store.apply({ remove: { elements: ['api'] } }, 'human');
    expect(store.snapshot().model.documents[0]!.blocks).toHaveLength(2);
  });

  it('repairs documents read from outside instead of refusing them', () => {
    const logs: string[] = [];
    const store = new Store({
      documents: [
        { id: 'a', name: 'A', parent: 'gone', blocks: [{ id: 'b-1', md: 'x' }, { id: 'b-1', md: 'y' }] },
        { id: 'bad', blocks: 'nope' },
      ],
      log: (m) => logs.push(m),
    });
    const [a] = store.snapshot().model.documents;
    expect(a!.parent).toBeUndefined();
    expect(new Set(a!.blocks.map((b) => b.id)).size).toBe(2);
    expect(logs).toEqual([
      expect.stringMatching(/skipped document `bad`/),
      expect.stringMatching(/a second block `b-1` became/),
      expect.stringMatching(/dropped its parent `gone` \(it does not exist\)/),
    ]);
  });
});

describe('mentions', () => {
  it('counts inline links, embeds and sources, per document and block', () => {
    const a = Document.parse({
      id: 'a',
      name: 'A',
      blocks: [
        { id: 'b-1', md: 'The [API](archweave:element/api) and [B](archweave:doc/b), again [the API](archweave:element/api).', sources: [{ type: 'element', id: 'db' }] },
        { id: 'b-2', embed: { item: { type: 'element', id: 'api' }, view: 'card' } },
      ],
    });
    expect(documentMentions(a).map((m) => `${m.via}:${m.ref.type}/${m.ref.id}@${m.blockId}`)).toEqual([
      'link:element/api@b-1',
      'link:doc/b@b-1',
      'link:element/api@b-1',
      'source:element/db@b-1',
      'embed:element/api@b-2',
    ]);
    const index = mentionIndex([a]);
    expect(index.get('element:api')).toEqual([{ docId: 'a', name: 'A', blockIds: ['b-1', 'b-2'] }]);
    expect(index.get('doc:b')).toEqual([{ docId: 'a', name: 'A', blockIds: ['b-1'] }]);
  });
});

describe('a page for others to read', () => {
  const model = Model.parse({
    elements: [{ id: 'order-service', name: 'Order service', kind: 'service' }],
    flows: [{ id: 'buy', name: 'Buy', steps: [{ from: 'order-service', to: 'order-service', label: 'store order' }] }],
    documents: [doc, { id: 'glossary', name: 'Glossary', blocks: [{ id: 'g1', md: 'Words, see [the guide](archweave:doc/guide).' }] }],
  });
  const withSources = Document.parse({
    ...doc,
    blocks: [{ id: 'b-1', md: 'Uses [the order service](archweave:element/order-service), see [terms](archweave:doc/glossary).', sources: [{ type: 'element', id: 'order-service' }] }, doc.blocks[3]],
  });

  it('exports Markdown: page links as .md files, model links as text, embeds named and rendered, a sources appendix', () => {
    expect(pageMarkdown(model, withSources).markdown).toBe(
      '# Guide\n\nUses the order service, see [terms](glossary.md).\n\n**Buy**\n\n1. **Order service → Order service**: store order\n\n## Sources\n\n- Order service (service)\n',
    );
  });

  it('gives the agent the selection with its occurrence and surroundings', () => {
    const ui = { perspective: 'docs' as const, docId: 'guide', selectedElementIds: [], selectedRelationIds: [], selectedShapeIds: [], docSelection: { blockId: 'b-text', text: 'order service', markdown: 'order service', occurrence: 2 } };
    expect(docContext(model, ui).docSelection).toMatchObject({
      blockId: 'b-text',
      occurrence: 2,
      matches: 2,
      before: 'The order service saves the order. Then the ',
      after: ' answers.',
    });
    const stale = { ...ui, docSelection: { ...ui.docSelection, markdown: 'gone' } };
    expect(docContext(model, stale).docSelection).toMatchObject({ hint: expect.stringContaining('call get_context again') });
    const block = 'The order service saves the order. Then the order service answers.';
    expect(docContext(model, { ...ui, docSelection: { ...ui.docSelection, block } }).docSelection).toMatchObject({ edit: expect.stringContaining('occurrence: 2, expect: <block>') });
    const draft = { ...ui, docSelection: { ...ui.docSelection, block: `${block} Unsaved.` } };
    expect(docContext(model, draft).docSelection).toMatchObject({ hint: expect.stringContaining('call get_context again') });
    expect(docContext(model, draft).docSelection).not.toHaveProperty('edit');
  });
});
