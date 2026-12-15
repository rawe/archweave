import DOMPurify from 'dompurify';
import { marked, Renderer, type Tokens } from 'marked';
import { pageHref, resolveLinks } from '../../shared/docs/pageExport.ts';
import type { Document } from '../../shared/model.ts';
import { highlightLines, languageFor } from '../code/highlight.ts';
import { useStore } from '../state/store.ts';
import { Embed } from './embeds/EmbedFrame.tsx';

/** Use the code drawer's colors for fenced examples. Highlight only at export time, off the typing path. */
class PageRenderer extends Renderer {
  override code(token: Tokens.Code) {
    const language = languageFor('', token.lang?.split(/\s+/)[0]);
    if (!language) return super.code(token);
    return super.code({ ...token, text: highlightLines(token.text, language).join('\n'), escaped: true });
  }
}

/** One text block as HTML: links to other pages point at their exported files, links to model items become plain text. */
export function blockHtml(md: string, href: (id: string, block?: string) => string | undefined): string {
  return DOMPurify.sanitize(marked.parse(resolveLinks(md, href), { async: false, gfm: true, renderer: new PageRenderer() }) as string);
}

/** A page as the exports show it: the title, the text and each embed in its chosen view, without any controls. */
export function PageStatic({ doc }: { doc: Document }) {
  const documents = useStore((s) => s.model.documents);
  const lookup = (id: string) => documents.find((d) => d.id === id);
  const href = pageHref(documents, doc.id, 'html');
  return (
    <>
      <header className="page-head">
        <h1 className="page-title">{doc.name}</h1>
        {doc.summary && <p className="page-summary">{doc.summary}</p>}
      </header>
      {doc.blocks.map((block) =>
        block.embed ? (
          <div key={block.id} id={block.id} className="page-static-embed">
            <Embed item={block.embed.item} view={block.embed.view} docs={lookup} static />
            {block.embed.caption && <p className="page-embed-caption">{block.embed.caption}</p>}
          </div>
        ) : block.md?.trim() ? (
          <div key={block.id} id={block.id} className="page-static-block page-prose" dangerouslySetInnerHTML={{ __html: blockHtml(block.md, href) }} />
        ) : null,
      )}
    </>
  );
}
