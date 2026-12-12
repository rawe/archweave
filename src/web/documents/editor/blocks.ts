/**
 * Between the editor's top-level nodes and the stored blocks: a node is serialized to one block's Markdown,
 * a block is parsed back into nodes carrying its id and sources.
 */
import type { JSONContent } from '@tiptap/core';
import type { MarkdownManager } from '@tiptap/markdown';
import type { Node as PMNode, Schema } from '@tiptap/pm/model';
import type { DocBlock, DocEmbed, DocRef } from '../../../shared/model.ts';

/** A block as the editor holds it right now (the stored form without anything the editor does not know). */
export interface Block {
  id: string;
  md?: string;
  embed?: DocEmbed;
  sources?: DocRef[];
}

const serialized = new WeakMap<PMNode, string>();

/** The block a top-level node stands for; undefined while it has no id yet. */
export function nodeToBlock(node: PMNode, markdown: MarkdownManager): Block | undefined {
  const id = node.attrs.id as string | null;
  if (!id) return undefined;
  const sources = (node.attrs.sources as DocRef[] | null) ?? undefined;
  const base = sources?.length ? { id, sources } : { id };
  if (node.type.name === 'embed') {
    const { item, view, caption } = node.attrs as { item: DocEmbed['item'] | null; view: string | null; caption: string | null };
    if (!item) return undefined;
    return { ...base, embed: { item, ...(view ? { view } : {}), ...(caption ? { caption } : {}) } };
  }
  let md = serialized.get(node);
  if (md === undefined) {
    // Paragraph keeps an empty paragraph as "&nbsp;" so whole documents keep blank lines; a block needs none.
    // A table comes wrapped in newlines; a block is stored without them, as splitting writes it.
    md = markdown
      .serialize({ type: 'doc', content: [node.toJSON() as JSONContent] })
      .replace(/^(?:&nbsp;| )$/, '')
      .replace(/^\n+|\n+$/g, '');
    serialized.set(node, md);
  }
  return { ...base, md };
}

/** The blocks of the editor's document, in order. */
export function editorBlocks(doc: PMNode, markdown: MarkdownManager): Block[] {
  const out: Block[] = [];
  doc.forEach((node) => {
    const block = nodeToBlock(node, markdown);
    if (block) out.push(block);
  });
  // The editor keeps an empty paragraph at the end to type into (and below an embed); it is no block yet.
  const last = doc.lastChild;
  if (last?.type.name === 'paragraph' && !last.content.size && !last.attrs.sources?.length && out.at(-1)?.id === last.attrs.id) out.pop();
  return out;
}

/** The nodes a stored block becomes: usually one; the first carries the id and sources. */
export function blockToNodes(block: DocBlock | Block, markdown: MarkdownManager): JSONContent[] {
  const attrs = { id: block.id, sources: block.sources?.length ? block.sources : null };
  if (block.embed) return [{ type: 'embed', attrs: { ...attrs, item: block.embed.item, view: block.embed.view ?? null, caption: block.embed.caption ?? null } }];
  const content = block.md?.trim() ? (markdown.parse(block.md).content ?? []) : [];
  if (!content.length) return [{ type: 'paragraph', attrs }];
  return content.map((node, i) => (i === 0 ? { ...node, attrs: { ...node.attrs, ...attrs } } : node));
}

const forms = new WeakMap<object, Block>();

/**
 * A stored block as the editor writes it once loaded (`_a_` comes back as `*a*`): what the block serializes to
 * while nobody types in it. Whether a block is edited is decided against this, never against the stored text.
 */
export function loadedForm(block: Block, schema: Schema, markdown: MarkdownManager): Block {
  if (block.embed) return block;
  let form = forms.get(block);
  if (!form) {
    form = nodeToBlock(schema.nodeFromJSON(blockToNodes(block, markdown)[0]), markdown) ?? block;
    forms.set(block, form);
  }
  return form;
}

export function documentContent(blocks: readonly (DocBlock | Block)[], markdown: MarkdownManager): JSONContent {
  const content = blocks.flatMap((b) => blockToNodes(b, markdown));
  return { type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] };
}

export function sameBlock(a: Block | DocBlock | undefined, b: Block | DocBlock | undefined): boolean {
  if (!a || !b) return a === b;
  return (a.md ?? '') === (b.md ?? '') && JSON.stringify(a.embed ?? null) === JSON.stringify(b.embed ?? null) && JSON.stringify(a.sources ?? []) === JSON.stringify(b.sources ?? []);
}
