/**
 * The editor's schema: what a page can hold, each top-level node carrying its block id (`UniqueID`) and
 * its sources, Markdown in and out through `@tiptap/markdown`. Kept free of React so tests can build the same
 * schema headless; the editor adds the node views.
 */
import { Extension, mergeAttributes, Node } from '@tiptap/core';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { UniqueID } from '@tiptap/extension-unique-id';
import { Placeholder } from '@tiptap/extensions';
import { Markdown } from '@tiptap/markdown';
import StarterKit from '@tiptap/starter-kit';
import { embedLine, newBlockId } from '../../../shared/docs/pages.ts';
import { formatRef, parseRef } from '../../../shared/docs/refs.ts';

/** The node types a page is made of at the top level: each is one block. */
export const BLOCK_TYPES = ['paragraph', 'heading', 'bulletList', 'orderedList', 'taskList', 'blockquote', 'codeBlock', 'horizontalRule', 'embed'];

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
        parseHTML: (el) => parseRef(`archweave:${el.getAttribute('data-item') ?? ''}`) ?? null,
        renderHTML: (attrs) => (attrs.item ? { 'data-item': formatRef(attrs.item).slice('archweave:'.length) } : {}),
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

/** `sources` on every block: the model items it was written from. Not copied to the second half of a split. */
const BlockSources = Extension.create({
  name: 'blockSources',
  addGlobalAttributes() {
    return [{ types: BLOCK_TYPES, attributes: { sources: { default: null, keepOnSplit: false, rendered: false } } }];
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
