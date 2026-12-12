import type { Editor } from '@tiptap/core';
import type { MarkdownManager } from '@tiptap/markdown';
import type { Mark, Node as PMNode } from '@tiptap/pm/model';
import { occurrences } from '../../../shared/documents/pages.ts';
import type { UiState } from '../../../shared/model.ts';

export type DocSelection = NonNullable<UiState['docSelection']>;

const START = '';
const END = '';

/**
 * What the human has selected, as the agent needs it: the block, the text as seen, the same text as it is
 * written in the block's Markdown, and which match of it in the block it is. The Markdown is found by serializing
 * the block with two marker characters at the selection's ends, so it is exact even for formatted text. The
 * markers carry the formatting all of the selected text shares, so delimiters stay outside the span (selecting
 * `blue` in `The **blue** one` reports `blue`), and a selection that cuts through formatting is widened to take
 * it whole (`e blu` reports `e **blue**`), so replacing the span keeps the block well formed.
 * Without a selection, the block the caret is in. `shown` gives the block's Markdown as the editor shows it.
 */
export function selectionReport(editor: Editor, markdown: MarkdownManager, shown: (blockId: string) => string | undefined = () => undefined): DocSelection | undefined {
  const { state } = editor;
  const { from, to, empty } = state.selection;
  const $from = state.doc.resolve(from);
  const start = $from.depth >= 1 ? $from.before(1) : from;
  const node = state.doc.nodeAt(start);
  const blockId = node?.attrs.id as string | undefined;
  if (!node || !blockId) return undefined;
  const block = shown(blockId)?.slice(0, 20000);
  const report = (sel: Omit<DocSelection, 'blockId' | 'block'>): DocSelection => ({ blockId, ...sel, ...(block !== undefined ? { block } : {}) });
  if (empty || node.type.name === 'embed' || $from.depth < 1) return report({ text: '', markdown: '' });
  if (!state.doc.textBetween(from, to).trim()) return report({ text: '', markdown: '' });
  const sharedMarks = (a: number, z: number) => {
    let shared: readonly Mark[] | undefined;
    state.doc.nodesBetween(a, z, (child) => {
      if (child.isText) shared = shared ? shared.filter((mark) => mark.isInSet(child.marks)) : child.marks;
    });
    return shared ?? [];
  };
  // Widen until no formatting run is cut: a mark the selected text does not share all through goes in whole.
  let a = from;
  let z = Math.min(to, start + node.nodeSize - 1);
  let shared = sharedMarks(a, z);
  const cuts = (inside: PMNode | null, outside: PMNode | null) => !!inside && !!outside && inside.marks.some((mark) => !mark.isInSet(shared) && mark.isInSet(outside.marks));
  for (let widened = true; widened; ) {
    const $a = state.doc.resolve(a);
    const $z = state.doc.resolve(z);
    widened = false;
    if (cuts($a.nodeAfter, $a.nodeBefore)) (a -= $a.nodeBefore!.nodeSize), (widened = true);
    if (cuts($z.nodeBefore, $z.nodeAfter)) (z += $z.nodeAfter!.nodeSize), (widened = true);
    if (widened) shared = sharedMarks(a, z);
  }
  const text = state.doc.textBetween(a, z, '\n', ' ').slice(0, 4000);
  const marker = (char: string) => state.schema.text(char, shared);
  const tr = state.tr.insert(z, marker(END)).insert(a, marker(START));
  const marked = tr.doc.nodeAt(start);
  if (!marked) return report({ text, markdown: text });
  const md = markdown.serialize({ type: 'doc', content: [marked.toJSON()] });
  const open = md.indexOf(START);
  const close = md.indexOf(END);
  if (open < 0 || close < open) return report({ text, markdown: text });
  const selected = md.slice(open + 1, close);
  const clean = md.replace(START, '').replace(END, '');
  const occurrence = occurrences(clean, selected).filter((i) => i < open).length + 1;
  return report({ text, markdown: selected.slice(0, 8000), occurrence });
}
