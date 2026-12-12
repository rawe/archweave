/**
 * Documents as pages of blocks (concept A): the one place a document changes, shared by the server's change
 * sets and the browser's optimistic apply, plus the readings of a document every side needs: its body as
 * Markdown, the items it mentions and the page tree.
 */
import { marked } from 'marked';
import { type BlockInput, type DocBlock, type DocEmbed, Document, type DocumentPatch, type DocRef } from '../model.ts';
import { embedRefs, listUri, parseListUri } from './lists.ts';
import { formatRef, parseRef, REF_TYPES, type RefType } from './refs.ts';

// ─── Blocks and Markdown ────────────────────────────────────────────────────

/** The top-level Markdown blocks of a text, each as written (trailing blank lines dropped). */
export function splitMarkdown(markdown: string): string[] {
  return marked
    .lexer(markdown)
    .filter((token) => token.type !== 'space')
    .map((token) => token.raw.replace(/^\n+/, '').trimEnd())
    .filter(Boolean);
}

const EMBED_LINE = /^!\[((?:[^\]\\]|\\.)*)\]\((archweave:[^)\s]+)\)$/;

/**
 * An embed written as Markdown, the way `markdown` bodies and `get_document` carry it: a paragraph that is
 * only an image whose target is an ArchWeave reference, `![caption](archweave:flow/checkout?view=steps)`.
 */
export function parseEmbedLine(md: string): DocEmbed | undefined {
  const match = EMBED_LINE.exec(md.trim());
  if (!match) return undefined;
  const [target, query = ''] = match[2]!.split('?') as [string, string?];
  const item = parseRef(target) ?? parseListUri(match[2]!);
  if (!item || item.type === 'doc') return undefined;
  const view = new URLSearchParams(query).get('view') ?? undefined;
  const caption = match[1]!.replace(/\\(.)/g, '$1').trim();
  return { item, ...(view ? { view } : {}), ...(caption ? { caption } : {}) };
}

export function embedLine(embed: DocEmbed): string {
  const caption = (embed.caption ?? '').replace(/[[\]\\]/g, '\\$&');
  if (!('id' in embed.item)) return `![${caption}](${listUri(embed.item)})`;
  return `![${caption}](${formatRef(embed.item)}${embed.view ? `?view=${encodeURIComponent(embed.view)}` : ''})`;
}

/** A block as Markdown: its text, or its embed line. */
export function blockMarkdown(block: DocBlock): string {
  return block.embed ? embedLine(block.embed) : (block.md ?? '');
}

/** The whole body as Markdown, blocks joined by blank lines, embeds as embed lines. */
export function documentBody(doc: Document): string {
  return doc.blocks
    .map(blockMarkdown)
    .filter((md) => md.trim())
    .join('\n\n');
}

/** A short random block id, unused in `taken`. */
export function newBlockId(taken: ReadonlySet<string>): string {
  for (;;) {
    const id = `b-${Math.random().toString(36).slice(2, 8).padEnd(6, '0')}`;
    if (!taken.has(id)) return id;
  }
}

/**
 * The blocks of a Markdown body. A block whose Markdown equals that of a block in `previous` (not yet taken,
 * in order) keeps that block's id and sources, so rewriting a body leaves untouched blocks addressable.
 */
export function blocksFromMarkdown(markdown: string, previous: readonly DocBlock[], newId: (taken: ReadonlySet<string>) => string = newBlockId): DocBlock[] {
  const unused = [...previous];
  const taken = new Set<string>();
  return splitMarkdown(markdown).map((md) => {
    const embed = parseEmbedLine(md);
    const at = unused.findIndex((b) => blockMarkdown(b) === md);
    const kept = at >= 0 ? unused.splice(at, 1)[0] : undefined;
    const id = kept?.id ?? newId(new Set([...taken, ...previous.map((b) => b.id)]));
    taken.add(id);
    return { id, ...(embed ? { embed } : { md }), ...(kept?.sources?.length ? { sources: kept.sources } : {}) };
  });
}

// ─── Patches ────────────────────────────────────────────────────────────────

export interface DocumentPatchContext {
  /** The id of the document: the existing one's, or the one a new document gets. */
  id: string;
  /** Block id generator; random by default. */
  newId?: (taken: ReadonlySet<string>) => string;
}

export interface DocumentPatchResult {
  document?: Document;
  /** One line per problem; a conflict names the block and carries its current Markdown. */
  errors: string[];
}

/** Every match of `find` in `text`, by start offset; matches do not overlap. */
export function occurrences(text: string, find: string): number[] {
  const out: number[] = [];
  if (!find) return out;
  for (let at = text.indexOf(find); at >= 0; at = text.indexOf(find, at + find.length)) out.push(at);
  return out;
}

function quoteBlock(md: string): string {
  return md ? `\n${md.split('\n').map((line) => `    ${line}`).join('\n')}` : ' (empty)';
}

/**
 * Applies a patch to `existing`, or creates the document (`name` is required then). Never mutates its inputs.
 * Order: `markdown`, `removeBlocks`, `setBlocks`, `replaceText`, `insertBlocks`, `moveBlocks`. Any error rejects
 * the whole patch; nothing is applied to a near match.
 */
export function applyDocumentPatch(existing: Document | undefined, patch: DocumentPatch, ctx: DocumentPatchContext): DocumentPatchResult {
  const at = `document \`${ctx.id}\``;
  const name = patch.name ?? existing?.name;
  if (name === undefined) return { errors: [`${at}: a new document needs \`name\`.`] };
  const newId = ctx.newId ?? newBlockId;
  const errors: string[] = [];
  let blocks: DocBlock[] = (existing?.blocks ?? []).map((b) => ({ ...b }));
  const index = (id: string) => blocks.findIndex((b) => b.id === id);
  const taken = () => new Set(blocks.map((b) => b.id));
  const noBlock = (where: string, id: string) => `${at} ${where}: there is no block \`${id}\`.${blocks.length ? ` Blocks: ${blocks.map((b) => `\`${b.id}\``).join(', ')}.` : ' The document is empty.'}`;

  if (patch.markdown !== undefined) blocks = blocksFromMarkdown(patch.markdown, blocks, newId);

  for (const entry of patch.removeBlocks ?? []) {
    const { id, expect } = typeof entry === 'string' ? { id: entry, expect: undefined } : entry;
    const i = index(id);
    // An embed is compared as its embed line: its text is empty, and a changed view or caption must not go unseen.
    const md = blocks[i] ? blockMarkdown(blocks[i]) : '';
    if (i < 0) errors.push(noBlock('removeBlocks', id));
    else if (expect !== undefined && expect !== md) errors.push(`${at} block \`${id}\`: it changed since it was read (\`expect\` does not match). Nothing was applied. The block reads now:${quoteBlock(md)}`);
    else blocks.splice(i, 1);
  }

  for (const entry of patch.setBlocks ?? []) {
    const i = index(entry.id);
    if (i < 0) {
      errors.push(noBlock('setBlocks', entry.id));
      continue;
    }
    const block = blocks[i]!;
    const where = `${at} block \`${entry.id}\``;
    if (entry.md !== undefined && entry.embed) {
      errors.push(`${where}: give \`md\` or \`embed\`, not both.`);
      continue;
    }
    if (entry.expect !== undefined && entry.expect !== (block.md ?? '')) {
      errors.push(`${where}: it changed since it was read (\`expect\` does not match). Nothing was applied. The block reads now:${quoteBlock(block.md ?? '')}`);
      continue;
    }
    const next: DocBlock = { id: block.id };
    if (entry.embed) next.embed = entry.embed;
    else if (entry.md !== undefined) next.md = entry.md;
    else if (block.embed) next.embed = block.embed;
    else next.md = block.md ?? '';
    const sources = entry.sources ?? block.sources;
    if (sources?.length) next.sources = sources;
    blocks[i] = next;
  }

  for (const entry of patch.replaceText ?? []) {
    const i = index(entry.block);
    if (i < 0) {
      errors.push(noBlock('replaceText', entry.block));
      continue;
    }
    const block = blocks[i]!;
    const where = `${at} block \`${entry.block}\``;
    if (block.embed) {
      errors.push(`${where}: replaceText works on text blocks; this block is an embed. Use setBlocks to change it.`);
      continue;
    }
    const md = block.md ?? '';
    if (entry.expect !== undefined && entry.expect !== md) {
      errors.push(`${where}: it changed since it was read (\`expect\` does not match). Nothing was applied. The block reads now:${quoteBlock(md)}`);
      continue;
    }
    const found = occurrences(md, entry.find);
    if (!found.length) {
      errors.push(`${where}: \`find\` does not occur in the block. Nothing was applied. The block reads now:${quoteBlock(md)}`);
      continue;
    }
    if (entry.occurrence === undefined && found.length > 1) {
      errors.push(`${where}: \`find\` occurs ${found.length} times in the block; give \`occurrence\` (1 to ${found.length}) to pick one. Nothing was applied. The block reads now:${quoteBlock(md)}`);
      continue;
    }
    const n = entry.occurrence ?? 1;
    if (n > found.length) {
      errors.push(`${where}: \`occurrence\` ${n} asked for, but \`find\` occurs ${found.length} time${found.length === 1 ? '' : 's'}. Nothing was applied. The block reads now:${quoteBlock(md)}`);
      continue;
    }
    const start = found[n - 1]!;
    blocks[i] = { ...block, md: md.slice(0, start) + entry.replace + md.slice(start + entry.find.length) };
  }

  const fresh = (input: BlockInput, where: string): DocBlock | undefined => {
    if (input.md !== undefined && input.embed) return void errors.push(`${where}: give \`md\` or \`embed\`, not both.`);
    if (input.id && taken().has(input.id)) return void errors.push(`${where}: block id \`${input.id}\` is taken in this document.`);
    const id = input.id ?? newId(taken());
    return { id, ...(input.embed ? { embed: input.embed } : { md: input.md ?? '' }), ...(input.sources?.length ? { sources: input.sources } : {}) };
  };
  (patch.insertBlocks ?? []).forEach((entry, n) => {
    let i = entry.after === undefined ? blocks.length : entry.after === null ? 0 : index(entry.after) + 1;
    if (entry.after && i === 0) return void errors.push(noBlock(`insertBlocks[${n}].after`, entry.after));
    entry.blocks.forEach((input, k) => {
      const block = fresh(input, `${at} insertBlocks[${n}].blocks[${k}]`);
      if (block) blocks.splice(i++, 0, block);
    });
  });

  for (const entry of patch.moveBlocks ?? []) {
    const i = index(entry.id);
    if (i < 0) {
      errors.push(noBlock('moveBlocks', entry.id));
      continue;
    }
    if (entry.after === entry.id) continue;
    const [block] = blocks.splice(i, 1);
    const target = entry.after === null ? 0 : index(entry.after) + 1;
    if (entry.after && target === 0) {
      blocks.splice(i, 0, block!);
      errors.push(noBlock('moveBlocks.after', entry.after));
      continue;
    }
    blocks.splice(target, 0, block!);
  }

  if (errors.length) return { errors };

  blocks = splitBlocks(blocks, newId);
  const document: Record<string, unknown> = { ...(existing ?? {}), id: ctx.id, name, blocks };
  if (patch.summary !== undefined) document.summary = patch.summary;
  if (patch.parent === null) delete document.parent;
  else if (patch.parent !== undefined) document.parent = patch.parent;
  if (patch.order === null) delete document.order;
  else if (patch.order !== undefined) document.order = patch.order;
  const parsed = Document.safeParse(document);
  if (!parsed.success) return { errors: parsed.error.issues.slice(0, 5).map((issue) => `${at} ${issue.path.join('.')}: ${issue.message}`) };
  return { document: parsed.data, errors: [] };
}

/** Text blocks holding several Markdown blocks are split, the first part keeping the id and the sources. */
function splitBlocks(blocks: DocBlock[], newId: (taken: ReadonlySet<string>) => string): DocBlock[] {
  if (!blocks.some((b) => b.md?.includes('\n'))) return blocks;
  const taken = new Set(blocks.map((b) => b.id));
  return blocks.flatMap((block) => {
    if (block.embed || !block.md?.trim()) return [block];
    const parts = splitMarkdown(block.md);
    if (parts.length <= 1) return [block];
    return parts.map((md, i) => {
      if (i === 0) return { ...block, md };
      const id = newId(taken);
      taken.add(id);
      const embed = parseEmbedLine(md);
      return embed ? { id, embed } : { id, md };
    });
  });
}

/** What is wrong inside one document by itself: duplicate block ids, blocks that are neither text nor embed. */
export function documentProblems(doc: Document): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const block of doc.blocks) {
    if (seen.has(block.id)) problems.push(`document \`${doc.id}\`: duplicate block id \`${block.id}\``);
    seen.add(block.id);
    if ((block.md !== undefined) === !!block.embed) problems.push(`document \`${doc.id}\` block \`${block.id}\`: a block holds either \`md\` or \`embed\``);
  }
  return problems;
}

/** The document made consistent in itself: fresh ids for repeated ones, an empty text for a block with neither. */
export function repairDocument(doc: Document): { document: Document; notes: string[] } {
  const notes: string[] = [];
  const seen = new Set<string>();
  const all = new Set(doc.blocks.map((b) => b.id));
  const blocks = doc.blocks.map((block) => {
    let next = block;
    if (seen.has(block.id)) {
      const id = newBlockId(all);
      all.add(id);
      notes.push(`document \`${doc.id}\`: a second block \`${block.id}\` became \`${id}\`.`);
      next = { ...next, id };
    }
    seen.add(next.id);
    if (next.md !== undefined && next.embed) {
      notes.push(`document \`${doc.id}\` block \`${next.id}\`: had both text and an embed; kept the embed.`);
      const { md: _md, ...rest } = next;
      next = rest;
    } else if (next.md === undefined && !next.embed) {
      notes.push(`document \`${doc.id}\` block \`${next.id}\`: had neither text nor an embed; it holds an empty text now.`);
      next = { ...next, md: '' };
    }
    return next;
  });
  return { document: notes.length ? { ...doc, blocks } : doc, notes };
}

// ─── Mentions ───────────────────────────────────────────────────────────────

const LINK = /\]\((archweave:[^)\s]+)\)/g;

/** The references inline links in a text point at, in order, with repeats. */
export function linkRefs(md: string): DocRef[] {
  const out: DocRef[] = [];
  for (const match of md.matchAll(LINK)) {
    const ref = parseRef(match[1]!.split('?')[0]!.split('#')[0]!);
    if (ref) out.push(ref);
  }
  return out;
}

export interface Mention {
  ref: DocRef;
  blockId: string;
  via: 'link' | 'embed' | 'source';
}

/** Everything a document points at, block by block: inline links, embeds and sources. */
export function documentMentions(doc: Document): Mention[] {
  const out: Mention[] = [];
  for (const block of doc.blocks) {
    if (block.embed) for (const ref of embedRefs(block.embed.item)) out.push({ ref, blockId: block.id, via: 'embed' });
    for (const ref of linkRefs(block.md ?? '')) out.push({ ref, blockId: block.id, via: 'link' });
    for (const ref of block.sources ?? []) out.push({ ref, blockId: block.id, via: 'source' });
  }
  return out;
}

export const refKey = (ref: DocRef) => `${ref.type}:${ref.id}`;

export interface MentionedIn {
  docId: string;
  name: string;
  blockIds: string[];
}

/** For each item key ("element:order-service"), the documents that mention it, with the blocks that do. */
export function mentionIndex(documents: readonly Document[]): Map<string, MentionedIn[]> {
  const index = new Map<string, MentionedIn[]>();
  for (const doc of documents) {
    const byKey = new Map<string, MentionedIn>();
    for (const m of documentMentions(doc)) {
      const key = refKey(m.ref);
      if (m.ref.type === 'doc' && m.ref.id === doc.id) continue;
      let entry = byKey.get(key);
      if (!entry) {
        entry = { docId: doc.id, name: doc.name, blockIds: [] };
        byKey.set(key, entry);
        index.set(key, [...(index.get(key) ?? []), entry]);
      }
      if (!entry.blockIds.includes(m.blockId)) entry.blockIds.push(m.blockId);
    }
  }
  return index;
}

const indexCache = new WeakMap<readonly Document[], Map<string, MentionedIn[]>>();

/** `mentionIndex`, built once per documents array (which a model revision never changes in place). */
export function mentions(documents: readonly Document[]): Map<string, MentionedIn[]> {
  let index = indexCache.get(documents);
  if (!index) indexCache.set(documents, (index = mentionIndex(documents)));
  return index;
}

/** The ids an embed, link or source names that do not exist (any more), as lints. */
export function missingTargets(doc: Document, exists: (ref: DocRef) => boolean): { blockId: string; ref: DocRef; via: Mention['via'] }[] {
  return documentMentions(doc).filter((m) => !exists(m.ref));
}

export function isRefType(type: string): type is RefType {
  return (REF_TYPES as readonly string[]).includes(type);
}

// ─── Page tree ──────────────────────────────────────────────────────────────

/** Siblings in page order: by `order`, then pages without one by name. */
export function sortPages<T extends Pick<Document, 'name' | 'order'>>(pages: readonly T[]): T[] {
  return [...pages].sort((a, b) => {
    if (a.order !== undefined && b.order !== undefined && a.order !== b.order) return a.order - b.order;
    if ((a.order === undefined) !== (b.order === undefined)) return a.order === undefined ? 1 : -1;
    return a.name.localeCompare(b.name);
  });
}

/** The child pages of `parent` (top-level pages for undefined); a page whose parent is missing counts as top level. */
export function childPages<T extends Pick<Document, 'id' | 'name' | 'order' | 'parent'>>(documents: readonly T[], parent: string | undefined): T[] {
  const ids = new Set(documents.map((d) => d.id));
  return sortPages(documents.filter((d) => (parent ? d.parent === parent : !d.parent || !ids.has(d.parent))));
}

/** Where a page is dropped: before or after `target` among its siblings, or as the last child of `target`. */
export interface PageDrop {
  target: string;
  place: 'before' | 'after' | 'inside';
}

/** Below this gap between two neighbours' orders the siblings are numbered afresh rather than halved again. */
const MIN_ORDER_GAP = 1 / 1024;

/**
 * The patches that move page `id` to `drop`: `[]` when it already sits there, undefined when the drop is
 * refused (onto the page itself or into its own subtree). The moved page takes the midpoint of its new
 * neighbours' orders, so a move usually rewrites one page; siblings are numbered only where they have to be:
 * the unordered ones (sorted by name) up to the moved page, or all ordered ones when there is no room left.
 */
export function movePage(documents: readonly Document[], id: string, drop: PageDrop): DocumentPatch[] | undefined {
  const byId = new Map(documents.map((d) => [d.id, d]));
  const page = byId.get(id);
  const target = byId.get(drop.target);
  if (!page || !target) return undefined;
  const treeParent = (d: Document) => (d.parent && byId.has(d.parent) ? d.parent : undefined);
  const seen = new Set<string>();
  for (let at: string | undefined = target.id; at && !seen.has(at); at = treeParent(byId.get(at)!)) {
    if (at === id) return undefined;
    seen.add(at);
  }

  const parent = drop.place === 'inside' ? target.id : treeParent(target);
  const siblings = childPages(documents, parent).filter((d) => d.id !== id);
  if (drop.place !== 'inside' && !siblings.includes(target)) return undefined; // a page in a parent cycle sits in no list
  const index = drop.place === 'inside' ? siblings.length : siblings.indexOf(target) + (drop.place === 'after' ? 1 : 0);
  const list = [...siblings.slice(0, index), page, ...siblings.slice(index)];
  const current = childPages(documents, treeParent(page));
  if (treeParent(page) === parent && current.every((d, i) => d === list[i])) return [];

  // Siblings come sorted with the ordered ones first, so an ordered page after the gap means all before it are ordered.
  const orders = new Map<Document, number>();
  const ordered = (d: Document | undefined): d is Document & { order: number } => !!d && d !== page && d.order !== undefined;
  const prev = list[index - 1];
  const next = list[index + 1];
  const number = (from: number, to: number, start: number) => list.slice(from, to + 1).forEach((d, i) => orders.set(d, start + i));
  if (ordered(next)) {
    if (!prev) orders.set(page, next.order - 1);
    else if (next.order - prev.order! > MIN_ORDER_GAP) orders.set(page, (prev.order! + next.order) / 2);
    else number(0, list.findLastIndex(ordered), 1);
  } else {
    const first = list.findIndex((d) => !ordered(d));
    number(first, index, (list[first - 1]?.order ?? 0) + 1);
  }

  return list.flatMap((d) => {
    const patch: DocumentPatch = { id: d.id };
    if (d === page && d.parent !== parent) patch.parent = parent ?? null;
    const order = orders.get(d);
    if (order !== undefined && order !== d.order) patch.order = order;
    return Object.keys(patch).length > 1 ? [patch] : [];
  });
}

/** Parent problems: unknown parents and cycles. */
export function pageTreeProblems(documents: readonly Document[]): string[] {
  const problems: string[] = [];
  const byId = new Map(documents.map((d) => [d.id, d]));
  const reported = new Set<string>();
  for (const doc of documents) {
    if (doc.parent !== undefined && !byId.has(doc.parent)) problems.push(`document \`${doc.id}\`: unknown parent \`${doc.parent}\``);
    const chain = [doc.id];
    let parent = doc.parent;
    while (parent && byId.has(parent)) {
      if (chain.includes(parent)) {
        const cycle = chain.slice(chain.indexOf(parent));
        if (!cycle.some((id) => reported.has(id))) {
          cycle.forEach((id) => reported.add(id));
          problems.push(`page cycle: ${[...cycle, parent].map((id) => `\`${id}\``).join(' → ')}`);
        }
        break;
      }
      chain.push(parent);
      parent = byId.get(parent)!.parent;
    }
  }
  return problems;
}

/** The heading outline of a document: level, text and block id of each heading block. */
export function headingOutline(doc: Document): { level: number; text: string; blockId: string }[] {
  return doc.blocks.flatMap((b) => {
    const match = /^(#{1,6})\s+(.*)$/.exec(b.md ?? '');
    return match ? [{ level: match[1]!.length, text: match[2]!.replace(/\s+#+\s*$/, '').trim(), blockId: b.id }] : [];
  });
}
