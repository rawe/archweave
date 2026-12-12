import { Editor, getSchema } from '@tiptap/core';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { CellSelection } from '@tiptap/pm/tables';
import { MarkdownManager } from '@tiptap/markdown';
import { describe, expect, it } from 'vitest';
import { blockToNodes, loadedForm, nodeToBlock, type Block } from '../../src/web/documents/editor/blocks.ts';
import { schemaExtensions } from '../../src/web/documents/editor/extensions.ts';
import { inHeaderRow } from '../../src/web/documents/editor/menus.tsx';
import { filterSlash } from '../../src/web/documents/editor/slash.ts';
import { selectionReport } from '../../src/web/documents/editor/selection.ts';
import { diffBlocks, planMerge } from '../../src/web/documents/editor/syncPlan.ts';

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

  it('distinguishes single records from lists on the slash menu', () => {
    for (const id of ['decision', 'requirement', 'decisions', 'requirements']) expect(filterSlash(id)[0]?.id).toBe(id);
  });

  it('keeps a document list through editing and patches its saved filter in place', () => {
    const block: Block = { id: 'b-2', embed: { item: { type: 'requirements', ids: ['second', 'first'] }, caption: 'Scope' } };
    expect(roundTrip(block)).toEqual([block]);
    const change: Block = { ...block, embed: { item: { type: 'requirements', filter: { about: 'api', only: true, statuses: ['accepted'] } } } };
    expect(diffBlocks('page', [block], roundTrip(change))).toMatchObject({ setBlocks: [{ id: 'b-2', embed: change.embed }] });
  });

  it('keeps the sources of a text block', () => {
    const block: Block = { id: 'b-3', md: 'Text.', sources: [{ type: 'element', id: 'api' }] };
    expect(roundTrip(block)).toEqual([block]);
  });

  // Tables as the editor writes them: columns padded to the widest cell, alignment in the separator row.
  const tables = [
    '| Name                 | Link                                    |\n| -------------------- | --------------------------------------- |\n| **bold** *it* `code` | [svc](archweave:element/order-service)  |\n| a \\| b               | [section](archweave:doc/guide#b-k3f9x2) |',
    '| Left | Center | Right |\n| :---- | :------: | -----: |\n| 1    | 2      | 3     |',
    '| `a\\|b` | ~~gone~~                 |\n| ------ | ------------------------ |\n|        | [x](https://example.com) |',
  ];
  for (const md of tables) {
    it(`keeps the table ${JSON.stringify(md.slice(0, 24))}`, () => {
      expect(roundTrip({ id: 'b-t', md })).toEqual([{ id: 'b-t', md }]);
    });
  }

  it('makes a table one node carrying the block id, and writes a hand-made table in its own form once', () => {
    const nodes = blockToNodes({ id: 'b-t', md: '| a | b |\n|---|:-:|\n| 1 | 2 |' }, markdown);
    expect(nodes).toHaveLength(1);
    expect(nodes[0]).toMatchObject({ type: 'table', attrs: { id: 'b-t' } });
    expect(JSON.stringify(nodes[0]!.content)).not.toContain('"id"');
    const written = '| a   | b   |\n| --- | :---: |\n| 1   | 2   |';
    expect(form({ id: 'b-t', md: '| a | b |\n|---|:-:|\n| 1 | 2 |' })).toEqual({ id: 'b-t', md: written });
    expect(roundTrip({ id: 'b-t', md: written })).toEqual([{ id: 'b-t', md: written }]);
  });

  it('holds inline content only in a table cell', () => {
    const list = { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph' }] }] };
    expect(() => schema.nodeFromJSON({ type: 'tableCell', content: [list] }).check()).toThrow();
    expect(() => schema.nodeFromJSON({ type: 'tableCell', content: [{ type: 'paragraph' }, { type: 'paragraph' }] }).check()).toThrow();
  });
});

const b = (id: string, md: string): Block => ({ id, md });
const form = (block: Block) => loadedForm(block, schema, markdown);

describe('diffBlocks', () => {
  const known = [b('a', 'A'), b('b', 'B'), b('c', 'C')];

  it('sends nothing when nothing changed, and nothing for an empty page', () => {
    expect(diffBlocks('d', known, known)).toBeUndefined();
    expect(diffBlocks('d', [], [b('x', '')])).toBeUndefined();
  });

  it('sends a changed block with what it was as expect', () => {
    expect(diffBlocks('d', known, [b('a', 'A'), b('b', 'B2'), b('c', 'C')])).toEqual({ id: 'd', setBlocks: [{ id: 'b', md: 'B2', expect: 'B' }] });
  });

  it('sends inserts after their predecessor and removals with what they were as expect', () => {
    expect(diffBlocks('d', known, [b('a', 'A'), b('n', 'New'), b('c', 'C')])).toEqual({
      id: 'd',
      removeBlocks: [{ id: 'b', expect: 'B' }],
      insertBlocks: [{ after: 'a', blocks: [{ id: 'n', md: 'New' }] }],
    });
  });

  it('moves only the blocks outside the longest kept run', () => {
    expect(diffBlocks('d', known, [b('c', 'C'), b('a', 'A'), b('b', 'B')])).toEqual({ id: 'd', moveBlocks: [{ id: 'c', after: null }] });
  });

  it('leaves blocks in conflict out', () => {
    expect(diffBlocks('d', known, [b('a', 'A'), b('b', 'mine'), b('c', 'C')], new Set(['b']))).toBeUndefined();
  });

  it('leaves a block alone that the editor writes differently than it is stored, until it is edited', () => {
    const stored = [b('a', 'Some _emphasis_.'), b('b', 'B')];
    expect(diffBlocks('d', stored, [b('a', 'Some *emphasis*.'), b('b', 'B2')], new Set(), form)).toEqual({ id: 'd', setBlocks: [{ id: 'b', md: 'B2', expect: 'B' }] });
    expect(diffBlocks('d', stored, [b('a', 'Some *emphasis* more.'), b('b', 'B')], new Set(), form)).toEqual({
      id: 'd',
      setBlocks: [{ id: 'a', md: 'Some *emphasis* more.', expect: 'Some _emphasis_.' }],
    });
  });

  it('sends only the fields of a block that changed', () => {
    const api = [{ type: 'element' as const, id: 'api' }];
    const withSources = [{ ...b('a', 'A'), sources: api }];
    expect(diffBlocks('d', withSources, [{ ...b('a', 'A2'), sources: api }])).toEqual({ id: 'd', setBlocks: [{ id: 'a', md: 'A2', expect: 'A' }] });
    expect(diffBlocks('d', withSources, [b('a', 'A')])).toEqual({ id: 'd', setBlocks: [{ id: 'a', sources: [] }] });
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
    expect([...plan.conflicts]).toEqual([['b', { theirs: b('b', 'theirs') }]]);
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

  it('brings back a block the human deleted when the server changed its text, as a conflict', () => {
    const plan = planMerge(known, [b('a', 'A'), b('b', 'theirs'), b('c', 'C')], [b('a', 'A'), b('c', 'C')]);
    expect(plan.ops).toEqual([{ op: 'insert', after: 'a', block: b('b', 'theirs') }]);
    expect([...plan.conflicts]).toEqual([['b', { theirs: b('b', 'theirs'), deleted: true }]]);
    expect(plan.known).toEqual([b('a', 'A'), b('b', 'theirs'), b('c', 'C')]);
    // Untouched on the server, or only its sources changed: the deletion is still to be sent.
    const sourced = { ...b('b', 'B'), sources: [{ type: 'element' as const, id: 'api' }] };
    for (const server of [known, [b('a', 'A'), sourced, b('c', 'C')]]) {
      const quiet = planMerge(known, server, [b('a', 'A'), b('c', 'C')]);
      expect(quiet.ops).toEqual([]);
      expect(quiet.conflicts.size).toBe(0);
    }
  });

  it('keeps a block the server removed when the human edited it', () => {
    const plan = planMerge(known, [b('a', 'A'), b('c', 'C')], [b('a', 'A'), b('b', 'edited'), b('c', 'C')]);
    expect(plan.ops).toEqual([]);
  });

  it('does not take a block the editor writes differently for an edit', () => {
    const stored = [b('a', 'Some _emphasis_.'), b('b', 'B')];
    const plan = planMerge(stored, [b('a', 'Some _emphasis_.'), b('b', 'B2')], [b('a', 'Some *emphasis*.'), b('b', 'B')], form);
    expect(plan.ops).toEqual([{ op: 'replace', block: b('b', 'B2') }]);
    expect(plan.conflicts.size).toBe(0);
    const theirs = planMerge(stored, [b('a', 'Their _text_.'), b('b', 'B')], [b('a', 'Some *emphasis*.'), b('b', 'B')], form);
    expect(theirs.ops).toEqual([{ op: 'replace', block: b('a', 'Their _text_.') }]);
  });

  it('follows server moves when the human did not reorder, keeping unsent blocks behind their predecessor', () => {
    const plan = planMerge(known, [b('c', 'C'), b('a', 'A'), b('b', 'B')], [b('a', 'A'), b('x', 'unsent'), b('b', 'B'), b('c', 'C')]);
    expect(plan.order).toEqual(['c', 'a', 'x', 'b']);
  });
});

describe('selectionReport', () => {
  /** The report for selecting `text` (its `nth` match in the visible text) in a block holding `md`. */
  function select(md: string, text: string, nth = 1) {
    const doc = schema.nodeFromJSON({ type: 'doc', content: blockToNodes({ id: 'b-1', md }, markdown) });
    let at = -1;
    for (let i = 0; i < nth; i++) at = doc.textContent.indexOf(text, at + 1);
    const from = at + 1;
    const state = EditorState.create({ doc, selection: TextSelection.create(doc, from, from + text.length) });
    return selectionReport({ state } as Editor, markdown, () => md);
  }

  it('keeps formatting delimiters outside the reported Markdown', () => {
    expect(select('The **blue** one', 'blue')).toEqual({ blockId: 'b-1', text: 'blue', markdown: 'blue', occurrence: 1, block: 'The **blue** one' });
    expect(select('A [blue link](https://example.com) here', 'blue')).toMatchObject({ markdown: 'blue' });
    expect(select('The **blue** and *the blue*', 'blue', 2)).toMatchObject({ markdown: 'blue', occurrence: 2 });
  });

  it('widens a selection that cuts through formatting to take it whole', () => {
    expect(select('The **blue** one', 'e blu')).toMatchObject({ text: 'e blue', markdown: 'e **blue**' });
    expect(select('The **blue** one', 'ue on')).toMatchObject({ text: 'blue on', markdown: '**blue** on' });
    expect(select('Some **bold *and italic* text**', 'and ital')).toMatchObject({ text: 'and ital', markdown: 'and ital' });
    expect(select('Some **bold *and italic* text**', 'bold and')).toMatchObject({ text: 'bold and italic', markdown: 'bold *and italic*' });
  });
});

describe('splitting a block', () => {
  it('leaves the sources with the half that keeps the block id', () => {
    const api = [{ type: 'element', id: 'api' }];
    const editor = new Editor({ element: null, extensions, content: { type: 'doc', content: [{ type: 'paragraph', attrs: { id: 'b-1', sources: api }, content: [{ type: 'text', text: 'Hello world' }] }] } });
    const start = EditorState.create({ doc: editor.state.doc, plugins: editor.extensionManager.plugins });
    for (const at of [6, 1, 12]) {
      const halves: { id: string; sources: unknown }[] = [];
      start.applyTransaction(start.tr.split(at)).state.doc.forEach((node) => void halves.push({ id: node.attrs.id, sources: node.attrs.sources }));
      expect(halves).toHaveLength(2);
      expect(halves.find((h) => h.id === 'b-1')?.sources).toEqual(api);
      expect(halves.find((h) => h.id !== 'b-1')?.sources).toBeNull();
    }
    editor.destroy();
  });
});

describe('the table bar', () => {
  it('knows when the selection touches the header row', () => {
    const doc = schema.nodeFromJSON({ type: 'doc', content: blockToNodes({ id: 'b-t', md: '| Head | Col |\n| --- | --- |\n| one | two |' }, markdown) });
    const cells: number[] = [];
    doc.descendants((node, pos) => void (node.type.name.startsWith('table') && node.type.name !== 'table' && node.type.name !== 'tableRow' && cells.push(pos)));
    const [head, , body] = cells as [number, number, number, number];
    const at = (pos: number) => EditorState.create({ doc, selection: TextSelection.create(doc, pos + 2) });
    expect(inHeaderRow(at(head))).toBe(true);
    expect(inHeaderRow(at(body))).toBe(false);
    expect(inHeaderRow(EditorState.create({ doc, selection: CellSelection.create(doc, head, body) }))).toBe(true);
    expect(inHeaderRow(EditorState.create({ doc, selection: CellSelection.create(doc, body, cells[3]!) }))).toBe(false);
  });
});
