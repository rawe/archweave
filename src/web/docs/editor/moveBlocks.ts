/**
 * Moving whole blocks: by dragging the handle in the left margin (or an embed itself), and with Alt+Shift+Up/Down.
 * A move takes the top-level node out and puts the same node back elsewhere, so it keeps its block id and the sync
 * sends a `moveBlocks` patch. ProseMirror's own drop goes through paste handling, where `UniqueID` gives the
 * dropped node a new id, and can land inside a list or a table cell; a moved block lands between blocks only.
 */
import { Extension } from '@tiptap/core';
import type { Node as PMNode, Slice } from '@tiptap/pm/model';
import { type EditorState, NodeSelection, Plugin, PluginKey, Selection, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';

/** Where the top-level node number `index` starts (the document's end for `index` = child count). */
export function blockStart(doc: PMNode, index: number): number {
  let pos = 0;
  for (let i = 0; i < index; i++) pos += doc.child(i).nodeSize;
  return pos;
}

/**
 * Moves the top-level node at `from` to the gap `to` (a position between top-level nodes, read before the move).
 * Returns where the node starts afterwards, or undefined when it would stay where it is.
 */
export function moveBlock(tr: Transaction, from: number, to: number): number | undefined {
  const node = tr.doc.nodeAt(from);
  if (!node || to === from || to === from + node.nodeSize) return undefined;
  const at = to > from ? to - node.nodeSize : to;
  tr.delete(from, from + node.nodeSize).insert(at, node);
  return at;
}

/** Moves the block holding the selection one place up or down, the selection going with it. */
export function moveBlockBy(state: EditorState, dir: -1 | 1): Transaction | undefined {
  const { doc, selection } = state;
  const index = selection.$from.index(0);
  const node = doc.maybeChild(index);
  const from = blockStart(doc, index);
  if (!node || selection.to > from + node.nodeSize) return undefined;
  const target = index + dir;
  // The empty paragraph at the end is where typing goes on; nothing moves below it.
  if (target < 0 || target >= doc.childCount || (dir > 0 && target === doc.childCount - 1 && isTrailing(doc))) return undefined;
  const tr = state.tr;
  const at = moveBlock(tr, from, blockStart(doc, dir < 0 ? target : target + 1));
  if (at === undefined) return undefined;
  const shift = at - from;
  const json = selection.toJSON() as { anchor: number; head?: number };
  tr.setSelection(Selection.fromJSON(tr.doc, { ...json, anchor: json.anchor + shift, ...(json.head !== undefined ? { head: json.head + shift } : {}) }));
  return tr.scrollIntoView();
}

const isTrailing = (doc: PMNode) => doc.lastChild?.type.name === 'paragraph' && !doc.lastChild.content.size;

/**
 * Starts dragging the top-level node at `pos` as a move, for a drag that starts outside the editor (the handle);
 * returns what to call when that drag ends. ProseMirror does not hear the end of a drag it did not start.
 */
export function dragBlock(view: EditorView, pos: number): () => void {
  const node = NodeSelection.create(view.state.doc, pos);
  const dragging = { slice: node.content(), move: true, node };
  view.dragging = dragging;
  blockDrags.set(view, { id: node.node.attrs.id as string, slice: dragging.slice });
  return () => {
    // Not the object set above: ProseMirror replaces it when the document changes during the drag. Later, as
    // ProseMirror's own dragend does, in case the drop comes after the end.
    const now = view.dragging;
    setTimeout(() => {
      if (view.dragging === now) view.dragging = null;
    }, 50);
  };
}

/**
 * The block of each view's block drag, by id, with the drag's slice: when a remote change replaces the dragged
 * node, ProseMirror drops it from `view.dragging` but keeps the slice, which still tells the drag is ours.
 */
const blockDrags = new WeakMap<EditorView, { id: string; slice: Slice }>();

/**
 * For a whole top-level block dragged as a move (from the handle, or an embed itself): where the block carrying
 * its id is now, or null when it is gone. Undefined for any other drag, which ProseMirror handles.
 */
function draggedBlock(view: EditorView): number | null | undefined {
  const dragging = view.dragging as { slice: Slice; move: boolean; node?: NodeSelection } | null;
  if (!dragging?.move) return undefined;
  const { node } = dragging;
  if (node && node.$from.depth === 0) blockDrags.set(view, { id: node.node.attrs.id as string, slice: dragging.slice });
  const drag = blockDrags.get(view);
  if (drag?.slice !== dragging.slice) return undefined;
  let at: number | null = null;
  view.state.doc.forEach((child, pos) => {
    if (at === null && child.attrs.id === drag.id) at = pos;
  });
  return at;
}

/** The gap nearest to a pointer height: before the first block whose middle is below it. */
function gapAt(view: EditorView, y: number): number {
  const { doc } = view.state;
  let gap: number | undefined;
  doc.forEach((_node, pos) => {
    if (gap !== undefined) return;
    const rect = (view.nodeDOM(pos) as HTMLElement | null)?.getBoundingClientRect?.();
    if (rect && y < rect.top + rect.height / 2) gap = pos;
  });
  if (gap !== undefined) return gap;
  return isTrailing(doc) ? doc.content.size - doc.lastChild!.nodeSize : doc.content.size;
}

/** While a block is dragged: the gap it would land in, null over a place where it would not move. */
type DropState = { gap: number | null } | null;

const key = new PluginKey<DropState>('moveBlocks');

function show(view: EditorView, drop: DropState) {
  const now = key.getState(view.state);
  if (now?.gap !== drop?.gap || !now !== !drop) view.dispatch(view.state.tr.setMeta(key, drop));
}

export const MoveBlocks = Extension.create({
  name: 'moveBlocks',
  // Before the editor's own drop handling, which would paste the block with a new id.
  priority: 1000,
  addKeyboardShortcuts() {
    const by = (dir: -1 | 1) => () => {
      const tr = moveBlockBy(this.editor.state, dir);
      if (tr) this.editor.view.dispatch(tr);
      return true;
    };
    return { 'Alt-Shift-ArrowUp': by(-1), 'Alt-Shift-ArrowDown': by(1) };
  },
  addProseMirrorPlugins() {
    return [
      new Plugin<DropState>({
        key,
        state: {
          init: () => null,
          apply: (tr, drop) => {
            const meta = tr.getMeta(key) as DropState | undefined;
            if (meta !== undefined) return meta;
            return drop?.gap != null && tr.docChanged ? { gap: tr.mapping.map(drop.gap) } : drop;
          },
        },
        props: {
          // The drop line sits on the block below the gap, or under the last block.
          decorations(state) {
            const gap = key.getState(state)?.gap;
            if (gap == null) return null;
            const $gap = state.doc.resolve(gap);
            const deco = $gap.nodeAfter
              ? Decoration.node(gap, gap + $gap.nodeAfter.nodeSize, { class: 'is-drop-before' })
              : $gap.nodeBefore && Decoration.node(gap - $gap.nodeBefore.nodeSize, gap, { class: 'is-drop-after' });
            return deco ? DecorationSet.create(state.doc, [deco]) : null;
          },
          // Hides the editor's text drop cursor while a whole block is dragged; the drop line stands in for it.
          attributes: (state): Record<string, string> => (key.getState(state) ? { class: 'is-moving-block' } : {}),
          handleDOMEvents: {
            dragover(view, event) {
              const from = draggedBlock(view);
              if (from === undefined) return false;
              event.preventDefault();
              if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
              if (from === null) return (show(view, { gap: null }), true);
              const size = view.state.doc.nodeAt(from)!.nodeSize;
              const gap = gapAt(view, event.clientY);
              show(view, { gap: gap === from || gap === from + size ? null : gap });
              return true;
            },
            dragleave(view, event) {
              if (draggedBlock(view) !== undefined && !view.dom.contains(event.relatedTarget as Node | null)) show(view, null);
              return false;
            },
            // Always taken while a block is dragged: ProseMirror's own drop would paste the slice, stale once a
            // remote change replaced the block, and could delete the selection. A block that is gone stays gone.
            drop(view, event) {
              const from = draggedBlock(view);
              if (from === undefined) return false;
              event.preventDefault();
              const gap = key.getState(view.state)?.gap;
              view.dragging = null;
              const tr = view.state.tr.setMeta(key, null);
              const at = gap == null || from === null ? undefined : moveBlock(tr, from, gap);
              if (at !== undefined) tr.setSelection(Selection.near(tr.doc.resolve(at)));
              view.dispatch(tr);
              view.focus();
              return true;
            },
          },
        },
        view(view) {
          const end = () => show(view, null);
          window.addEventListener('dragend', end);
          return { destroy: () => window.removeEventListener('dragend', end) };
        },
      }),
    ];
  },
});
