/**
 * A page as a Markdown file, for the browser's "Export Markdown" and the agent's `export` tool: block text
 * joined by blank lines, embeds rendered through `embedMarkdown`, links to other pages turned into relative
 * `.md` paths, links to model items into plain text, and an optional appendix of the sources.
 */
import type { Document, Model } from '../model.ts';
import { embedMarkdown } from './embedMarkdown.ts';
import { describeRef, parseRef, type DocLookup } from './refs.ts';

const LINK = /(!?)\[((?:[^\]\\]|\\.)*)\]\((archweave:[^)\s]+)\)/g;

/** Rewrites the ArchWeave links of a text: `doc` links through `docHref` (or to plain text), all others to plain text. */
export function resolveLinks(md: string, docHref?: (id: string, anchor?: string) => string): string {
  return md.replace(LINK, (whole, bang: string, text: string, target: string) => {
    if (bang) return whole;
    const [uri, anchor] = target.split('#') as [string, string?];
    const ref = parseRef(uri);
    if (ref?.type === 'doc' && docHref) return `[${text}](${docHref(ref.id, anchor)})`;
    return text;
  });
}

export interface PageMarkdownOptions {
  /** Append a "Sources" section listing every item the blocks name as their source. Default true. */
  sources?: boolean;
  assetDir?: string;
}

export function pageMarkdown(model: Model, doc: Document, options: PageMarkdownOptions = {}): { markdown: string; assets: Record<string, string> } {
  const docs: DocLookup = (id) => model.documents.find((d) => d.id === id);
  const parts = [`# ${doc.name}`];
  if (doc.summary.trim()) parts.push(`_${doc.summary.trim()}_`);
  const assets: Record<string, string> = {};
  const sources = new Map<string, string>();
  for (const block of doc.blocks) {
    if (block.embed) {
      const md = embedMarkdown(model, block.embed.item, block.embed.view, { assetDir: options.assetDir });
      // A drawn diagram carries its name as the image's text; other embeds get it as a line above them.
      const info = describeRef(model, block.embed.item, docs);
      if (block.embed.item.type !== 'diagram' && info.exists) parts.push(`**${info.name}**`);
      parts.push(md.markdown);
      if (block.embed.caption?.trim()) parts.push(`_${block.embed.caption.trim()}_`);
      Object.assign(assets, md.assets);
    } else if (block.md?.trim()) {
      parts.push(resolveLinks(block.md, (id, anchor) => `${encodeURIComponent(id)}.md${anchor ? `#${anchor}` : ''}`));
    }
    for (const ref of block.sources ?? []) {
      const info = describeRef(model, ref, docs);
      sources.set(`${ref.type}:${ref.id}`, `- ${info.name} (${info.exists ? info.label : `missing ${info.label}`})`);
    }
  }
  if ((options.sources ?? true) && sources.size) parts.push('## Sources', [...sources.values()].join('\n'));
  return { markdown: `${parts.join('\n\n')}\n`, assets };
}
