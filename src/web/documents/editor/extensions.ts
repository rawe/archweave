/**
 * The editor's schema: what a page can hold, each top-level node carrying its block id (`UniqueID`) and
 * its sources, Markdown in and out through `@tiptap/markdown`. Kept free of React so tests can build the same
 * schema headless; the editor adds the node views.
 */
import { Extension, mergeAttributes, Node } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin } from '@tiptap/pm/state';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import { UniqueID } from '@tiptap/extension-unique-id';
import { Placeholder } from '@tiptap/extensions';
import { Markdown } from '@tiptap/markdown';
import StarterKit from '@tiptap/starter-kit';
import { listUri, parseListUri } from '../../../shared/documents/lists.ts';
import { embedLine, newBlockId } from '../../../shared/documents/pages.ts';
import { formatRef, parseRef } from '../../../shared/documents/refs.ts';

/** The node types a page is made of at the top level: each is one block. */
export const BLOCK_TYPES = ['paragraph', 'heading', 'bulletList', 'orderedList', 'taskList', 'blockquote', 'codeBlock', 'horizontalRule', 'table', 'embed'];

/**
 * A GFM table: cells hold one paragraph of inline content, which is all a Markdown table cell can store. A plain
 * `<table>` (no node view): no column resizing, so no widths to lose on the way to Markdown.
 */
const tableExtensions = [
  Table.configure({ resizable: false, View: null }),
  TableRow,
  TableHeader.extend({ content: 'paragraph' }),
  TableCell.extend({ content: 'paragraph' }),
];

/** A model item shown live; an atom, rendered by a node view. */
export const EmbedNode = Node.create({
  name: 'embed',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() {
    return {
      item: {
        default: null,
        parseHTML: (el) => {
          const uri = `archweave:${el.getAttribute('data-item') ?? ''}`;
          return parseRef(uri) ?? parseListUri(uri) ?? null;
        },
        renderHTML: ({ item }) => (item ? { 'data-item': ('id' in item ? formatRef(item) : listUri(item)).slice('archweave:'.length) } : {}),
      },
      view: { default: null, parseHTML: (el) => el.getAttribute('data-view'), renderHTML: (attrs) => (attrs.view ? { 'data-view': attrs.view } : {}) },
      caption: { default: null, parseHTML: (el) => el.getAttribute('data-caption'), renderHTML: (attrs) => (attrs.caption ? { 'data-caption': attrs.caption } : {}) },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-embed]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-embed': '' })];
  },
  renderMarkdown: (node) => (node.attrs?.item ? embedLine({ item: node.attrs.item, view: node.attrs.view ?? undefined, caption: node.attrs.caption ?? undefined }) : ''),
});

/**
 * `sources` on every block: the model items it was written from. A split leaves them with the half that keeps the
 * block id: `keepOnSplit` covers a split at the end only, so a block that gets a new id (from `UniqueID`) next to
 * one with the same sources loses its copy.
 */
const BlockSources = Extension.create({
  name: 'blockSources',
  addGlobalAttributes() {
    return [{ types: BLOCK_TYPES, attributes: { sources: { default: null, keepOnSplit: false, rendered: false } } }];
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        appendTransaction(transactions, oldState, newState) {
          if (!transactions.some((tr) => tr.docChanged) || transactions.some((tr) => tr.getMeta('remote'))) return;
          const old = new Set<string>();
          oldState.doc.forEach((node) => void old.add(node.attrs.id));
          const tr = newState.tr;
          let previous: PMNode | null = null;
          newState.doc.forEach((node, pos, index) => {
            const next = index + 1 < newState.doc.childCount ? newState.doc.child(index + 1) : null;
            const copied = (other: PMNode | null) => !!other && JSON.stringify(other.attrs.sources) === JSON.stringify(node.attrs.sources);
            if (node.attrs.sources?.length && node.attrs.id && !old.has(node.attrs.id) && (copied(previous) || copied(next))) tr.setNodeAttribute(pos, 'sources', null);
            previous = node;
          });
          return tr.docChanged ? tr : undefined;
        },
      }),
    ];
  },
});

const allowArchweave = (url: string, ctx: { defaultValidate: (url: string) => boolean }) => url.startsWith('archweave:') || ctx.defaultValidate(url);

/** Everything but the node views and the interactive plugins (slash menu, `@`). */
export function schemaExtensions(options: { placeholder?: boolean; embed?: typeof EmbedNode } = {}) {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3] },
      underline: false,
      link: { openOnClick: false, autolink: true, protocols: ['archweave'], isAllowedUri: allowArchweave, HTMLAttributes: { rel: null, target: null } },
    }),
    TaskList,
    TaskItem.configure({ nested: true }),
    ...tableExtensions,
    options.embed ?? EmbedNode,
    BlockSources,
    UniqueID.configure({ types: BLOCK_TYPES, generateID: () => newBlockId(new Set()) }),
    Markdown.configure({ markedOptions: { gfm: true } }),
    ...(options.placeholder
      ? [
          Placeholder.configure({
            placeholder: ({ node, editor }) => (node.type.name === 'heading' ? 'Heading' : editor.state.doc.childCount <= 1 ? 'Write, or press / for blocks and embeds' : "Press / for blocks, @ to link"),
            includeChildren: false,
          }),
        ]
      : []),
  ];
}
