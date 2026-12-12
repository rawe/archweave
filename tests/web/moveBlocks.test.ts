import { Editor } from '@tiptap/core';
import { NodeSelection, TextSelection, type Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { describe, expect, it, vi } from 'vitest';
import { editorBlocks } from '../../src/web/documents/editor/blocks.ts';
import { schemaExtensions } from '../../src/web/documents/editor/extensions.ts';
import { blockStart, dragBlock, moveBlock, moveBlockBy, MoveBlocks } from '../../src/web/documents/editor/moveBlocks.ts';
import { diffBlocks } from '../../src/web/documents/editor/syncPlan.ts';

const para = (id: string, text?: string) => ({ type: 'paragraph', attrs: { id }, content: text ? [{ type: 'text', text }] : [] });
const embed = (id: string) => ({ type: 'embed', attrs: { id, item: { type: 'flow', id: 'checkout' } } });

/** An editor with the page's schema and plugins (UniqueID among them), holding the given top-level nodes. */
function page(...content: object[]) {
  return new Editor({ element: null, extensions: [...schemaExtensions({}), MoveBlocks], content: { type: 'doc', content } });
}

const ids = (editor: Editor) => {
  const out: string[] = [];
  editor.state.doc.forEach((node) => void out.push(node.attrs.id));
  return out;
};

describe('moving blocks', () => {
  it('moves the node itself, so it keeps its id, and the sync sends a move', () => {
    const editor = page(para('a', 'A'), embed('e'), para('b', 'B'), para('c', 'C'));
    const known = editorBlocks(editor.state.doc, editor.markdown!);
    const doc = editor.state.doc;
    const tr = editor.state.tr;
    expect(moveBlock(tr, blockStart(doc, 1), blockStart(doc, 4))).toBe(blockStart(doc, 4) - doc.child(1).nodeSize);
    editor.view.dispatch(tr);
    expect(ids(editor)).toEqual(['a', 'b', 'c', 'e']);
    expect(diffBlocks('d', known, editorBlocks(editor.state.doc, editor.markdown!))).toEqual({ id: 'd', moveBlocks: [{ id: 'e', after: 'c' }] });
    editor.destroy();
  });

  it('does nothing for a gap right beside the block', () => {
    const editor = page(para('a', 'A'), para('b', 'B'));
    const doc = editor.state.doc;
    expect(moveBlock(editor.state.tr, blockStart(doc, 1), blockStart(doc, 1))).toBeUndefined();
    expect(moveBlock(editor.state.tr, blockStart(doc, 1), blockStart(doc, 2))).toBeUndefined();
    editor.destroy();
  });

  it('moves the block with the caret one place, the caret going along, never below the empty paragraph at the end', () => {
    const editor = page(para('a', 'Alpha'), para('b', 'Beta'), para('t'));
    const inBeta = blockStart(editor.state.doc, 1) + 3;
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, inBeta)));
    editor.view.dispatch(moveBlockBy(editor.state, -1)!);
    expect(ids(editor)).toEqual(['b', 'a', 't']);
    expect(editor.state.selection.from).toBe(3);
    editor.view.dispatch(moveBlockBy(editor.state, 1)!);
    expect(ids(editor)).toEqual(['a', 'b', 't']);
    expect(moveBlockBy(editor.state, 1)).toBeUndefined();
    editor.destroy();
  });

  it('moves a selected embed and keeps it selected', () => {
    const editor = page(para('a', 'A'), embed('e'), para('b', 'B'));
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, blockStart(editor.state.doc, 1))));
    editor.view.dispatch(moveBlockBy(editor.state, -1)!);
    expect(ids(editor)).toEqual(['e', 'a', 'b']);
    expect(editor.state.selection).toBeInstanceOf(NodeSelection);
    expect((editor.state.selection as NodeSelection).node.attrs.id).toBe('e');
    editor.destroy();
  });

  it('ends a block drag even when ProseMirror replaced the drag meanwhile', () => {
    vi.useFakeTimers();
    const editor = page(para('a', 'A'), para('b', 'B'));
    // A headless editor has no view; the drag only needs the state and the \`dragging\` slot.
    const view = { state: editor.state, dragging: null } as unknown as EditorView;
    const end = dragBlock(view, blockStart(editor.state.doc, 1));
    expect(view.dragging?.move).toBe(true);
    // As \`updateDraggedNode\` does when the document changes during the drag (a remote change).
    view.dragging = { ...view.dragging! };
    end();
    vi.runAllTimers();
    expect(view.dragging).toBeNull();
    vi.useRealTimers();
    editor.destroy();
  });

  it('moves the block that now carries the dragged id after a remote change replaced it, and never drops the stale slice', () => {
    const editor = page(para('a', 'A'), para('b', 'B'), para('c', 'C'));
    const plugin = editor.extensionManager.plugins.find((p) => (p as unknown as { key: string }).key === 'moveBlocks$')!;
    const { dragover, drop } = plugin.spec.props!.handleDOMEvents!;
    // A headless stand-in for the view (an unmounted editor's state has no plugins): no DOM, so the pointer is
    // below every block and the gap is the end.
    const view = {
      state: editor.state.reconfigure({ plugins: editor.extensionManager.plugins }),
      dragging: null,
      dispatch: (tr: Transaction) => (view.state = view.state.apply(tr)),
      nodeDOM: () => null,
      focus: () => undefined,
    } as unknown as EditorView;
    const event = () => ({ preventDefault: vi.fn(), clientY: 0, dataTransfer: null, relatedTarget: null }) as unknown as DragEvent;
    /** A remote change to the block, and what ProseMirror's \`updateDraggedNode\` then does: the node is gone, the slice stays. */
    const remote = (change: (tr: Transaction) => void) => {
      const tr = view.state.tr;
      change(tr);
      view.dispatch(tr);
      view.dragging = { slice: view.dragging!.slice, move: true } as EditorView['dragging'];
    };
    const ids = () => {
      const out: string[] = [];
      view.state.doc.forEach((node) => void out.push(`${node.attrs.id}:${node.textContent}`));
      return out;
    };

    dragBlock(view, 0);
    remote((tr) => tr.replaceWith(0, 3, view.state.schema.nodes.paragraph!.create({ id: 'a' }, view.state.schema.text('Agent'))));
    expect(dragover!.call(plugin, view, event())).toBe(true);
    expect(drop!.call(plugin, view, event())).toBe(true);
    expect(ids()).toEqual(['b:B', 'c:C', 'a:Agent']);

    dragBlock(view, 0);
    remote((tr) => tr.delete(0, 3));
    expect(dragover!.call(plugin, view, event())).toBe(true);
    expect(drop!.call(plugin, view, event())).toBe(true);
    expect(ids()).toEqual(['c:C', 'a:Agent']);
    expect(view.dragging).toBeNull();
    editor.destroy();
  });
});
