import { Editor } from '@tiptap/core';
import { MarkdownManager } from '@tiptap/markdown';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Store } from '../../src/server/store.ts';
import type { DocBlock, DocumentPatch } from '../../src/shared/model.ts';
import { documentContent, editorBlocks } from '../../src/web/documents/editor/blocks.ts';
import { schemaExtensions } from '../../src/web/documents/editor/extensions.ts';
import { FLUSH_MS, PageSync } from '../../src/web/documents/editor/sync.ts';
import type { DocChannel } from '../../src/web/state/docChannel.ts';

vi.mock('../../src/web/api.ts', () => ({
  ApiError: class extends Error {},
  api: { undo: vi.fn(async () => ({ revision: 1 })), publish: vi.fn(async () => ({ folder: '.archweave/published', pages: 1, files: [] })) },
}));

const extensions = schemaExtensions({});
const markdown = new MarkdownManager({ extensions });

/** An open page on a server store, reached through a fake channel that talks to the store directly. */
function openPage(blocks: DocBlock[]) {
  const server = new Store({ model: { documents: [{ id: 'guide', name: 'Guide', blocks }] } });
  const settles: (() => Promise<boolean>)[] = [];
  const sent: DocumentPatch[] = [];
  // While deaf, the page hears nothing of the server, as when a change and a patch cross on the wire.
  let heard: ReturnType<Store['snapshot']> | undefined;
  // While stalled, a patch is applied but its acknowledgement waits; while refusing, the server refuses every patch.
  let stalled: Promise<void> | undefined;
  let refusing = false;
  const channel: DocChannel = {
    latest: (id) => {
      const snapshot = heard ?? server.snapshot();
      return { revision: snapshot.revision, doc: snapshot.model.documents.find((d) => d.id === id) };
    },
    follow: (listener) => server.subscribe(() => !heard && listener()),
    async send(patch) {
      sent.push(patch);
      if (refusing) return { ok: false, refused: 'Refused for the test.' };
      let revision: number;
      try {
        revision = server.apply({ documents: [patch] }, 'human').revision;
      } catch (error) {
        return { ok: false, refused: (error as Error).message };
      }
      await stalled;
      return { ok: true, revision };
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
  /** Typing at the end of a block. */
  const append = (id: string, text: string) => edit((tr) => tr.insertText(text, at(id).pos + at(id).size - 1));
  const ids = () => {
    const out: string[] = [];
    editor.state.doc.forEach((node) => void out.push(node.attrs.id));
    return out;
  };
  const shown = () => editorBlocks(editor.state.doc, markdown).map((b) => [b.id, b.md]);
  const stored = () => server.snapshot().model.documents[0]!.blocks.map((b) => [b.id, b.md]);
  const deaf = (on: boolean) => (heard = on ? server.snapshot() : undefined);
  /** Holds acknowledgements back until the returned function is called. */
  const stall = () => {
    let release!: () => void;
    stalled = new Promise((resolve) => (release = resolve));
    return () => ((stalled = undefined), release());
  };
  const refuse = (on: boolean) => (refusing = on);
  const agent = (patch: Omit<DocumentPatch, 'id'>) => server.apply({ documents: [{ id: 'guide', ...patch }] }, 'agent');
  pages.push({ editor, sync });
  return { server, settles, sent, editor, sync, edit, append, at, ids, shown, stored, deaf, stall, refuse, agent };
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

  it('lets a page closed while its save is in flight follow the agent in the blocks the human did not touch', async () => {
    const page = openPage([
      { id: 'b-1', md: 'Alpha' },
      { id: 'b-2', md: 'Beta' },
    ]);
    page.append('b-1', ' mine');
    const release = page.stall();
    void page.sync.flush();
    page.sync.close();
    page.agent({ removeBlocks: ['b-2'], insertBlocks: [{ after: 'b-1', blocks: [{ id: 'b-3', md: 'Agent' }] }] });
    release();
    await page.sync.settle();
    expect(page.stored()).toEqual([
      ['b-1', 'Alpha mine'],
      ['b-3', 'Agent'],
    ]);
    expect(page.sent).toHaveLength(1);
  });

  it('brings back an erased last block in the node that still carries its id, not in a second one', async () => {
    const page = openPage([
      { id: 'b-1', md: 'Keep' },
      { id: 'b-2', md: 'Old text' },
    ]);
    // Erased, the last paragraph stays as the empty one at the end, which is no block.
    page.edit((tr) => tr.delete(page.at('b-2').pos + 1, page.at('b-2').pos + page.at('b-2').size - 1));
    page.agent({ setBlocks: [{ id: 'b-2', md: 'Agent text' }] });
    expect(page.ids().filter((id) => id === 'b-2')).toHaveLength(1);
    expect(page.shown()).toEqual([
      ['b-1', 'Keep'],
      ['b-2', 'Agent text'],
    ]);
    page.sync.resolve('b-2', 'theirs');
    await page.sync.settle();
    expect(page.stored()).toEqual(page.shown());
  });

  it('keeps the human\'s text when "Keep mine" is chosen while the save of another block is in flight', async () => {
    const page = openPage([
      { id: 'b-1', md: 'Alpha' },
      { id: 'b-2', md: 'Beta' },
    ]);
    page.append('b-1', ' mine');
    page.agent({ setBlocks: [{ id: 'b-1', md: 'Agent' }] });
    expect(page.sync.getStatus().conflicts.has('b-1')).toBe(true);
    page.append('b-2', ' more');
    const release = page.stall();
    const saving = page.sync.flush();
    page.sync.resolve('b-1', 'mine');
    release();
    await saving;
    await page.sync.settle();
    expect(page.stored()).toEqual([
      ['b-1', 'Alpha mine'],
      ['b-2', 'Beta more'],
    ]);
    expect(page.shown()).toEqual(page.stored());
  });

  it('reports whether the unsent edits reached the server', async () => {
    const page = openPage([{ id: 'b-1', md: 'Alpha' }]);
    page.append('b-1', ' typing');
    page.refuse(true);
    expect(await page.sync.settle()).toBe(false);
    page.refuse(false);
    expect(await page.sync.settle()).toBe(true);
    expect(page.stored()).toEqual([['b-1', 'Alpha typing']]);
  });

  it('refuses a deletion of an embed the agent changed meanwhile, and brings it back as a conflict', async () => {
    const embed = { item: { type: 'flow' as const, id: 'checkout' } };
    const page = openPage([
      { id: 'b-1', md: 'Keep' },
      { id: 'b-2', embed },
    ]);
    page.edit((tr) => tr.delete(page.at('b-2').pos, page.at('b-2').pos + page.at('b-2').size));
    page.deaf(true);
    page.agent({ setBlocks: [{ id: 'b-2', embed: { ...embed, view: 'sequence' } }] });
    page.deaf(false);
    await page.sync.settle();
    expect(page.sent[0]).toEqual({ id: 'guide', removeBlocks: [{ id: 'b-2', expect: '![](archweave:flow/checkout)' }] });
    expect(page.server.snapshot().model.documents[0]!.blocks[1]).toEqual({ id: 'b-2', embed: { ...embed, view: 'sequence' } });
    expect(page.sync.getStatus().conflicts.get('b-2')).toMatchObject({ deleted: true });
    // The refusal quotes the embed as it reads now.
    expect(() => page.agent({ removeBlocks: [{ id: 'b-2', expect: '' }] })).toThrow('![](archweave:flow/checkout?view=sequence)');
  });

  it('drops a conflict once the agent\'s change is undone, and offers the newest version while it stands', async () => {
    const page = openPage([{ id: 'b-1', md: 'Old' }]);
    page.append('b-1', ' mine');
    page.agent({ setBlocks: [{ id: 'b-1', md: 'Agent one' }] });
    expect(page.sync.getStatus().conflicts.get('b-1')?.theirs.md).toBe('Agent one');
    page.agent({ setBlocks: [{ id: 'b-1', md: 'Agent two' }] });
    expect(page.sync.getStatus().conflicts.get('b-1')?.theirs.md).toBe('Agent two');
    // Both agent edits are one undo step: the server is back at the text the human started from.
    page.server.undo();
    expect(page.sync.getStatus().conflicts.size).toBe(0);
    await page.sync.settle();
    expect(page.stored()).toEqual([['b-1', 'Old mine']]);
  });

  it('saves the human\'s edit by itself once the conflict goes because the agent\'s change was undone', async () => {
    vi.useFakeTimers();
    try {
      const page = openPage([{ id: 'b-1', md: 'Old' }]);
      page.append('b-1', ' mine');
      page.agent({ setBlocks: [{ id: 'b-1', md: 'Agent' }] });
      await vi.advanceTimersByTimeAsync(FLUSH_MS);
      expect(page.sent).toEqual([]);
      page.server.undo();
      expect(page.sync.getStatus().conflicts.size).toBe(0);
      await vi.advanceTimersByTimeAsync(FLUSH_MS);
      expect(page.stored()).toEqual([['b-1', 'Old mine']]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports a text conflict as not saved, and keeps the human\'s draft when the page is left with it', async () => {
    const page = openPage([
      { id: 'b-1', md: 'Alpha' },
      { id: 'b-2', md: 'Beta' },
    ]);
    page.append('b-1', ' mine');
    page.agent({ setBlocks: [{ id: 'b-1', md: 'Agent' }] });
    expect(await page.sync.settle()).toBe(false);
    page.sync.close();
    expect(await page.sync.settle()).toBe(true);
    expect(page.stored()).toEqual([
      ['b-1', 'Alpha mine'],
      ['b-2', 'Beta'],
    ]);
    // The agent's version is one Undo away.
    page.server.undo();
    expect(page.stored()[0]).toEqual(['b-1', 'Agent']);
  });

  it('leaves a deleted block the agent changed in place when the page is left with that conflict', async () => {
    const page = openPage([
      { id: 'b-1', md: 'Keep' },
      { id: 'b-2', md: 'Old text' },
    ]);
    page.edit((tr) => tr.delete(page.at('b-2').pos, page.at('b-2').pos + page.at('b-2').size));
    page.agent({ setBlocks: [{ id: 'b-2', md: 'Agent text' }] });
    expect(await page.sync.settle()).toBe(true);
    page.sync.close();
    await page.sync.settle();
    expect(page.stored()).toEqual([
      ['b-1', 'Keep'],
      ['b-2', 'Agent text'],
    ]);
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
      return true;
    });
    await undo();
    release();
    expect(order).toEqual(['settled', 'undo']);
  });

  it('does not ask the server while page edits could not be saved, and says so', async () => {
    const { getState, holdUnsaved, undo } = await import('../../src/web/state/store.ts');
    const { api } = await import('../../src/web/api.ts');
    vi.mocked(api.undo).mockClear();
    const release = holdUnsaved(async () => false);
    await undo();
    release();
    expect(api.undo).not.toHaveBeenCalled();
    expect(getState().toasts.at(-1)).toMatchObject({ tone: 'error', text: 'Undo skipped: the page has changes that are not saved yet' });
  });

  it('publishes what the server has while page edits are not saved, and says they are not included', async () => {
    const { getState, holdUnsaved } = await import('../../src/web/state/store.ts');
    const { publishPages } = await import('../../src/web/documents/pageActions.ts');
    const { api } = await import('../../src/web/api.ts');
    const release = holdUnsaved(async () => false);
    await publishPages();
    release();
    expect(api.publish).toHaveBeenCalled();
    expect(getState().toasts.at(-1)).toMatchObject({ text: 'Published 1 page to .archweave/published', detail: 'Changes on the page that are not saved yet are not included.' });
  });
});
