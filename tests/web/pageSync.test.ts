import { Editor } from '@tiptap/core';
import { MarkdownManager } from '@tiptap/markdown';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Store } from '../../src/server/store.ts';
import type { DocumentPatch } from '../../src/shared/model.ts';
import { documentContent, editorBlocks } from '../../src/web/docs/editor/blocks.ts';
import { schemaExtensions } from '../../src/web/docs/editor/extensions.ts';
import { PageSync } from '../../src/web/docs/editor/sync.ts';
import type { DocChannel } from '../../src/web/state/docChannel.ts';

vi.mock('../../src/web/api.ts', () => ({
  ApiError: class extends Error {},
  api: { undo: vi.fn(async () => ({ revision: 1 })) },
}));

const extensions = schemaExtensions({});
const markdown = new MarkdownManager({ extensions });

/** An open page on a server store, reached through a fake channel that talks to the store directly. */
function openPage(blocks: { id: string; md: string }[]) {
  const server = new Store({ model: { documents: [{ id: 'guide', name: 'Guide', blocks }] } });
  const settles: (() => Promise<void>)[] = [];
  const sent: DocumentPatch[] = [];
  // While deaf, the page hears nothing of the server, as when a change and a patch cross on the wire.
  let heard: ReturnType<Store['snapshot']> | undefined;
  const channel: DocChannel = {
    latest: (id) => {
      const snapshot = heard ?? server.snapshot();
      return { revision: snapshot.revision, doc: snapshot.model.documents.find((d) => d.id === id) };
    },
    follow: (listener) => server.subscribe(() => !heard && listener()),
    async send(patch) {
      sent.push(patch);
      try {
        return { ok: true, revision: server.apply({ documents: [patch] }, 'human').revision };
      } catch (error) {
        return { ok: false, refused: (error as Error).message };
      }
    },
    warn: () => undefined,
    hold: (settle) => (settles.push(settle), () => void settles.splice(settles.indexOf(settle), 1)),
  };
  const editor = new Editor({ element: null, extensions, content: documentContent(blocks, markdown) });
  const sync = new PageSync('guide', editor, markdown, blocks, channel);
  /** A change the human makes in the editor. */
  const edit = (change: (tr: Editor['state']['tr']) => void) => {
    const tr = editor.state.tr;
    change(tr);
    editor.view.dispatch(tr);
    sync.changed();
  };
  const at = (id: string) => {
    let found = { pos: -1, size: 0 };
    editor.state.doc.forEach((node, pos) => {
      if (node.attrs.id === id) found = { pos, size: node.nodeSize };
    });
    return found;
  };
  const shown = () => editorBlocks(editor.state.doc, markdown).map((b) => [b.id, b.md]);
  const stored = () => server.snapshot().model.documents[0]!.blocks.map((b) => [b.id, b.md]);
  const deaf = (on: boolean) => (heard = on ? server.snapshot() : undefined);
  pages.push({ editor, sync });
  return { server, settles, sent, editor, sync, edit, at, shown, stored, deaf };
}

const pages: { editor: Editor; sync: PageSync }[] = [];
afterEach(() => {
  for (const { editor, sync } of pages.splice(0)) {
    sync.close();
    editor.destroy();
  }
});

describe('PageSync', () => {
  it('sends unsent typing when asked to settle, and follows the undo of the whole edit without a conflict', async () => {
    const page = openPage([
      { id: 'b-1', md: 'Hello' },
      { id: 'b-2', md: 'Second' },
    ]);
    page.edit((tr) => tr.insertText(' world', page.at('b-1').pos + 6));
    await page.sync.settle();
    page.edit((tr) => tr.insert(page.at('b-2').pos + page.at('b-2').size, page.editor.schema.nodes.paragraph!.create({ id: 'b-3' }, page.editor.schema.text('Third'))));
    expect(page.settles).toHaveLength(1);
    await page.settles[0]!();
    expect(page.stored()).toEqual([
      ['b-1', 'Hello world'],
      ['b-2', 'Second'],
      ['b-3', 'Third'],
    ]);

    page.server.undo();
    expect(page.shown()).toEqual([
      ['b-1', 'Hello'],
      ['b-2', 'Second'],
    ]);
    expect(page.sync.getStatus().conflicts.size).toBe(0);
    await page.sync.settle();
    expect(page.sent).toHaveLength(2);
  });

  it('brings back a block the human deleted while the agent changed it, and deletes it only when told', async () => {
    const page = openPage([
      { id: 'b-1', md: 'Keep' },
      { id: 'b-2', md: 'Old text' },
    ]);
    page.edit((tr) => tr.delete(page.at('b-2').pos, page.at('b-2').pos + page.at('b-2').size));
    page.server.apply({ documents: [{ id: 'guide', setBlocks: [{ id: 'b-2', md: 'Agent text' }] }] }, 'agent');
    expect(page.shown()).toEqual([
      ['b-1', 'Keep'],
      ['b-2', 'Agent text'],
    ]);
    expect([...page.sync.getStatus().conflicts]).toEqual([['b-2', { theirs: { id: 'b-2', md: 'Agent text' }, deleted: true }]]);
    await page.sync.settle();
    expect(page.sent).toEqual([]);

    page.sync.resolve('b-2', 'mine');
    await page.sync.settle();
    expect(page.sent).toEqual([{ id: 'guide', removeBlocks: [{ id: 'b-2', expect: 'Agent text' }] }]);
    expect(page.stored()).toEqual([['b-1', 'Keep']]);
    expect(page.sync.getStatus().conflicts.size).toBe(0);
  });

  it('turns a refused deletion into the same conflict', async () => {
    const page = openPage([
      { id: 'b-1', md: 'Keep' },
      { id: 'b-2', md: 'Old text' },
    ]);
    page.edit((tr) => tr.delete(page.at('b-2').pos, page.at('b-2').pos + page.at('b-2').size));
    // The agent's change reaches the server before the deletion, but the page hears of it only after.
    page.deaf(true);
    page.server.apply({ documents: [{ id: 'guide', setBlocks: [{ id: 'b-2', md: 'Agent text' }] }] }, 'agent');
    page.deaf(false);
    await page.sync.settle();
    expect(page.sent[0]).toEqual({ id: 'guide', removeBlocks: [{ id: 'b-2', expect: 'Old text' }] });
    expect(page.stored()).toEqual([
      ['b-1', 'Keep'],
      ['b-2', 'Agent text'],
    ]);
    expect(page.shown()).toEqual(page.stored());
    expect(page.sync.getStatus().conflicts.get('b-2')).toMatchObject({ deleted: true });
  });
});

describe('the global undo', () => {
  it('waits for unsent page edits before it asks the server', async () => {
    const { holdUnsaved, undo } = await import('../../src/web/state/store.ts');
    const { api } = await import('../../src/web/api.ts');
    const order: string[] = [];
    vi.mocked(api.undo).mockImplementation(async () => (order.push('undo'), { revision: 2 }));
    const release = holdUnsaved(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      order.push('settled');
    });
    await undo();
    release();
    expect(order).toEqual(['settled', 'undo']);
  });
});
