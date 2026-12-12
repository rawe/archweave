import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { pageHref, resolveLinks } from '../../shared/documents/pageExport.ts';
import type { Document } from '../../shared/model.ts';
import { useStore } from '../state/store.ts';
import { Embed } from './embeds/EmbedFrame.tsx';

/** One text block as HTML: links to other pages point at their exported files, links to model items become plain text. */
export function blockHtml(md: string, href: (id: string, block?: string) => string | undefined): string {
  return DOMPurify.sanitize(marked.parse(resolveLinks(md, href), { async: false, gfm: true }) as string);
}

/** A page as the exports show it: the title, the text and each embed in its chosen view, without any controls. */
export function PageStatic({ doc }: { doc: Document }) {
  const documents = useStore((s) => s.model.documents);
  const lookup = (id: string) => documents.find((d) => d.id === id);
  const href = pageHref(documents, doc.id, 'html');
  return (
    <>
      <h1 className="doc-title">{doc.name}</h1>
      {doc.summary && <p className="page-static-summary">{doc.summary}</p>}
      {doc.blocks.map((block) =>
        block.embed ? (
          <div key={block.id} id={block.id} className="page-static-embed">
            <Embed item={block.embed.item} view={block.embed.view} docs={lookup} static />
            {block.embed.caption && <p className="page-embed-caption is-static">{block.embed.caption}</p>}
          </div>
        ) : block.md?.trim() ? (
          <div key={block.id} id={block.id} className="page-static-block markdown" dangerouslySetInnerHTML={{ __html: blockHtml(block.md, href) }} />
        ) : null,
      )}
    </>
  );
}
