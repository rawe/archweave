/**
 * A page as a Markdown file, the one place a page is resolved for readers outside ArchWeave: the browser's
 * "Export Markdown", the agent's `export` tool and publishing. Block text joined by blank lines, embeds rendered
 * through `embedMarkdown`, links to other pages turned into relative `.md` paths, links to model items into plain
 * text, an anchor before every block a page links to, and an optional appendix of the sources.
 */
import { marked, type Token } from 'marked';
import type { Document, Model } from '../model.ts';
import { LIST_LABEL } from './lists.ts';
import { embedMarkdown, type EmbedMarkdownOptions } from './embedMarkdown.ts';
import { describeRef, type DocLookup, parseLink } from './refs.ts';

/** An inline link to an ArchWeave URI and where it stands in the text. */
interface ArchweaveLink {
  start: number;
  end: number;
  /** The link text as written in the source, between the brackets. */
  text: string;
  href: string;
}

/** The parts of a token that hold other tokens: inline content, list items, table cells. */
type TokenTree = { type?: string; raw?: string; href?: string; tokens?: TokenTree[]; items?: TokenTree[]; header?: TokenTree[]; rows?: TokenTree[][] };

/** Finds `raw` in `src` from `from` line by line (a nested token's raw lacks the quote marks and indentation of its lines). */
function locate(src: string, raw: string, from: number): [number, number] | undefined {
  let start = -1;
  let at = from;
  for (const line of raw.split('\n')) {
    const part = line.trim();
    if (!part) continue;
    const i = src.indexOf(part, at);
    if (i < 0) return undefined;
    if (start < 0) start = i;
    at = i + part.length;
  }
  return start < 0 ? undefined : [start, at];
}

/**
 * The inline links `[text](archweave:…)` of a Markdown text, in order. Read from marked's tokens, so link-shaped
 * text inside code spans and code blocks is not a link. Every token is located in the source after the one
 * before it, so a link is never confused with the same text in code ahead of it.
 */
export function archweaveLinks(md: string): ArchweaveLink[] {
  const links: ArchweaveLink[] = [];
  let cursor = 0;
  const walk = (tokens: readonly TokenTree[]) => {
    for (const token of tokens) {
      const children = token.tokens ?? token.items ?? (token.header ? [...token.header, ...(token.rows ?? []).flat()] : undefined);
      if (token.type === 'link' && token.href?.startsWith('archweave:') && token.raw?.startsWith('[')) {
        const at = locate(md, token.raw, cursor);
        if (!at) continue;
        const close = md.lastIndexOf('](', at[1]);
        links.push({ start: at[0], end: at[1], text: md.slice(at[0] + 1, close), href: token.href });
        cursor = at[1];
      } else if (children) walk(children);
      else if (token.raw) cursor = locate(md, token.raw, cursor)?.[1] ?? cursor;
    }
  };
  walk(marked.lexer(md) as Token[] as TokenTree[]);
  return links;
}

/**
 * Rewrites the ArchWeave links of a text: a page link to what `docHref` returns, every other link (and a page link
 * `docHref` refuses) to its text. Text inside code is left as written.
 */
export function resolveLinks(md: string, docHref?: (id: string, block?: string) => string | undefined): string {
  let out = md;
  for (const link of archweaveLinks(md).reverse()) {
    const target = parseLink(link.href);
    const href = target?.ref.type === 'doc' ? docHref?.(target.ref.id, target.block) : undefined;
    out = out.slice(0, link.start) + (href ? `[${link.text}](${href})` : link.text) + out.slice(link.end);
  }
  return out;
}

/**
 * How exported pages link to each other: `<id>.<ext>`, with `#<block>` while that block exists, only `#<block>`
 * within the page itself; undefined (the link becomes text) when the page is gone.
 */
export function pageHref(documents: readonly Document[], from: string, ext: string): (id: string, block?: string) => string | undefined {
  return (id, block) => {
    const target = documents.find((d) => d.id === id);
    if (!target) return undefined;
    const anchor = block && target.blocks.some((b) => b.id === block) ? block : undefined;
    if (anchor && id === from) return `#${anchor}`;
    return `${encodeURIComponent(id)}.${ext}${anchor ? `#${anchor}` : ''}`;
  };
}

/** The blocks of `docId` that a link in any page points at: the only ones that need an anchor. */
export function linkedBlocks(documents: readonly Document[], docId: string): Set<string> {
  const out = new Set<string>();
  for (const doc of documents) {
    for (const block of doc.blocks) {
      if (!block.md?.includes('archweave:doc/')) continue;
      for (const link of archweaveLinks(block.md)) {
        const target = parseLink(link.href);
        if (target?.block && target.ref.type === 'doc' && target.ref.id === docId) out.add(target.block);
      }
    }
  }
  return out;
}

export interface PageMarkdownOptions extends EmbedMarkdownOptions {
  /** Append a "Sources" section listing every item the blocks name as their source. Default true. */
  sources?: boolean;
}

export function pageMarkdown(model: Model, doc: Document, options: PageMarkdownOptions = {}): { markdown: string; assets: Record<string, string> } {
  const docs: DocLookup = (id) => model.documents.find((d) => d.id === id);
  const href = pageHref(model.documents, doc.id, 'md');
  const anchored = linkedBlocks(model.documents, doc.id);
  const parts = [`# ${doc.name}`];
  if (doc.summary.trim()) parts.push(`_${doc.summary.trim()}_`);
  const assets: Record<string, string> = {};
  const sources = new Map<string, string>();
  for (const block of doc.blocks) {
    const text = !block.embed && block.md?.trim();
    if ((block.embed || text) && anchored.has(block.id)) parts.push(`<a id="${block.id}"></a>`);
    if (block.embed) {
      const md = embedMarkdown(model, block.embed.item, block.embed.view, options);
      // A drawn diagram carries its name as the image's text; other embeds get it as a line above them.
      const { item } = block.embed;
      if (!('id' in item)) parts.push(`**${LIST_LABEL[item.type]}**`);
      else {
        const info = describeRef(model, item, docs);
        if (item.type !== 'diagram' && info.exists) parts.push(`**${info.name}**`);
      }
      parts.push(md.markdown);
      if (block.embed.caption?.trim()) parts.push(`_${block.embed.caption.trim()}_`);
      Object.assign(assets, md.assets);
    } else if (text) {
      parts.push(resolveLinks(block.md!, href));
    }
    for (const ref of block.sources ?? []) {
      const info = describeRef(model, ref, docs);
      sources.set(`${ref.type}:${ref.id}`, `- ${info.name} (${info.exists ? info.label : `missing ${info.label}`})`);
    }
  }
  if ((options.sources ?? true) && sources.size) parts.push('## Sources', [...sources.values()].join('\n'));
  return { markdown: `${parts.join('\n\n')}\n`, assets };
}
