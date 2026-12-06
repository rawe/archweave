import { getSchema } from '@tiptap/core';
import { MarkdownManager } from '@tiptap/markdown';
import { describe, expect, it } from 'vitest';
import { blockToNodes, nodeToBlock, type Block } from '../../src/web/docs/editor/blocks.ts';
import { schemaExtensions } from '../../src/web/docs/editor/extensions.ts';
import { diffBlocks, planMerge } from '../../src/web/docs/editor/syncPlan.ts';

const extensions = schemaExtensions({});
const schema = getSchema(extensions);
const markdown = new MarkdownManager({ extensions });

/** A stored block through the editor and back: what the editor would send for an untouched block. */
function roundTrip(block: Block): Block[] {
  return blockToNodes(block, markdown).map((json) => nodeToBlock(schema.nodeFromJSON(json), markdown)!);
}

describe('block Markdown round trip', () => {
  const samples = [
    '## A heading',
    'A paragraph with **bold**, *italic*, `code` and a [link](https://example.com).',
    'Links into the model: [the order service](archweave:element/order-service) and [a page](archweave:doc/glossary).',
    '- one\n- two\n  - nested',
    '1. first\n2. second',
    '- [ ] open task\n- [x] done task',
    '> A quote\n> over two lines',
    '```ts\nconst a = 1;\n```',
    '---',
  ];
  for (const md of samples) {
    it(`keeps ${JSON.stringify(md.slice(0, 30))}`, () => {
      const [back] = roundTrip({ id: 'b-1', md });
      expect(back).toEqual({ id: 'b-1', md });
    });
  }

  it('keeps an embed, its view, caption and sources', () => {
    const block: Block = { id: 'b-2', embed: { item: { type: 'flow', id: 'checkout' }, view: 'steps', caption: 'Checkout' }, sources: [{ type: 'element', id: 'api' }] };
    expect(roundTrip(block)).toEqual([block]);
  });

  it('keeps the sources of a text block', () => {
    const block: Block = { id: 'b-3', md: 'Text.', sources: [{ type: 'element', id: 'api' }] };
    expect(roundTrip(block)).toEqual([block]);
  });
});

const b = (id: string, md: string): Block => ({ id, md });

describe('diffBlocks', () => {
  const known = [b('a', 'A'), b('b', 'B'), b('c', 'C')];

  it('sends nothing when nothing changed, and nothing for an empty page', () => {
    expect(diffBlocks('d', known, known)).toBeUndefined();
    expect(diffBlocks('d', [], [b('x', '')])).toBeUndefined();
  });

  it('sends a changed block with what it was as expect', () => {
    expect(diffBlocks('d', known, [b('a', 'A'), b('b', 'B2'), b('c', 'C')])).toEqual({ id: 'd', setBlocks: [{ id: 'b', md: 'B2', expect: 'B', sources: undefined }] });
  });

  it('sends inserts after their predecessor and removals by id', () => {
    expect(diffBlocks('d', known, [b('a', 'A'), b('n', 'New'), b('c', 'C')])).toEqual({
      id: 'd',
      removeBlocks: ['b'],
      insertBlocks: [{ after: 'a', blocks: [{ id: 'n', md: 'New' }] }],
    });
  });

  it('moves only the blocks outside the longest kept run', () => {
    expect(diffBlocks('d', known, [b('c', 'C'), b('a', 'A'), b('b', 'B')])).toEqual({ id: 'd', moveBlocks: [{ id: 'c', after: null }] });
  });

  it('leaves blocks in conflict out', () => {
    expect(diffBlocks('d', known, [b('a', 'A'), b('b', 'mine'), b('c', 'C')], new Set(['b']))).toBeUndefined();
  });
});

describe('planMerge', () => {
  const known = [b('a', 'A'), b('b', 'B'), b('c', 'C')];

  it('takes the server where the human did not touch the block', () => {
    const plan = planMerge(known, [b('a', 'A2'), b('b', 'B'), b('c', 'C')], [b('a', 'A'), b('b', 'B typing'), b('c', 'C')]);
    expect(plan.ops).toEqual([{ op: 'replace', block: b('a', 'A2') }]);
    expect(plan.conflicts.size).toBe(0);
    expect(plan.known).toEqual([b('a', 'A2'), b('b', 'B'), b('c', 'C')]);
  });

  it('flags a block both changed and keeps the ancestor as known', () => {
    const plan = planMerge(known, [b('a', 'A'), b('b', 'theirs'), b('c', 'C')], [b('a', 'A'), b('b', 'mine'), b('c', 'C')]);
    expect(plan.ops).toEqual([]);
    expect([...plan.conflicts]).toEqual([['b', b('b', 'theirs')]]);
    expect(plan.known[1]).toEqual(b('b', 'B'));
  });

  it('treats the same change on both sides as agreement', () => {
    const plan = planMerge(known, [b('a', 'A'), b('b', 'same'), b('c', 'C')], [b('a', 'A'), b('b', 'same'), b('c', 'C')]);
    expect(plan.ops).toEqual([]);
    expect(plan.conflicts.size).toBe(0);
  });

  it('inserts server blocks after their predecessor and removes untouched blocks the server removed', () => {
    const plan = planMerge(known, [b('a', 'A'), b('n', 'New'), b('c', 'C')], known);
    expect(plan.ops).toEqual([
      { op: 'insert', after: 'a', block: b('n', 'New') },
      { op: 'remove', id: 'b' },
    ]);
  });

  it('keeps a block the server removed when the human edited it', () => {
    const plan = planMerge(known, [b('a', 'A'), b('c', 'C')], [b('a', 'A'), b('b', 'edited'), b('c', 'C')]);
    expect(plan.ops).toEqual([]);
  });

  it('follows server moves when the human did not reorder, keeping unsent blocks behind their predecessor', () => {
    const plan = planMerge(known, [b('c', 'C'), b('a', 'A'), b('b', 'B')], [b('a', 'A'), b('x', 'unsent'), b('b', 'B'), b('c', 'C')]);
    expect(plan.order).toEqual(['c', 'a', 'x', 'b']);
  });
});
