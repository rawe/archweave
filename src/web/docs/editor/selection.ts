import type { Editor } from '@tiptap/core';
import type { MarkdownManager } from '@tiptap/markdown';
import { occurrences } from '../../../shared/docs/pages.ts';
import type { UiState } from '../../../shared/model.ts';

export type DocSelection = NonNullable<UiState['docSelection']>;

const START = '';
const END = '';

/**
 * What the human has selected, as the agent needs it: the block, the text as seen, the same text as it is
 * written in the block's Markdown, and which match of it in the block it is. The Markdown is found by serializing
 * the block with two marker characters at the selection's ends, so it is exact even for formatted text.
 * Without a selection, the block the caret is in.
 */
export function selectionReport(editor: Editor, markdown: MarkdownManager): DocSelection | undefined {
  const { state } = editor;
  const { from, to, empty } = state.selection;
  const $from = state.doc.resolve(from);
  const start = $from.depth >= 1 ? $from.before(1) : from;
  const node = state.doc.nodeAt(start);
  const blockId = node?.attrs.id as string | undefined;
  if (!node || !blockId) return undefined;
  if (empty || node.type.name === 'embed' || $from.depth < 1) return { blockId, text: '', markdown: '' };
  const end = Math.min(to, start + node.nodeSize - 1);
  const text = state.doc.textBetween(from, end, '\n', ' ').slice(0, 4000);
  if (!text.trim()) return { blockId, text: '', markdown: '' };
  const tr = state.tr.insertText(END, end).insertText(START, from);
  const marked = tr.doc.nodeAt(start);
  if (!marked) return { blockId, text, markdown: text };
  const md = markdown.serialize({ type: 'doc', content: [marked.toJSON()] });
  const a = md.indexOf(START);
  const b = md.indexOf(END);
  if (a < 0 || b < a) return { blockId, text, markdown: text };
  const selected = md.slice(a + 1, b);
  const clean = md.replace(START, '').replace(END, '');
  const occurrence = occurrences(clean, selected).filter((i) => i < a).length + 1;
  return { blockId, text, markdown: selected.slice(0, 8000), occurrence };
}
