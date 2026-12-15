import { useRef, useState } from 'react';
import { BookUp, Clipboard, Ellipsis, FileCode2, FileDown, FilePlus2, FolderUp, Printer, Text, Trash } from 'lucide-react';
import { pageMarkdown } from '../../shared/docs/pageExport.ts';
import type { Document } from '../../shared/model.ts';
import { Menu } from '../chrome/primitives.tsx';
import { getState, toast } from '../state/store.ts';
import { copyRichText, downloadHtml, downloadMarkdown, printHtml, renderStaticHtml } from './exportHtml.ts';
import { createPage, deletePage, publishPages } from './pageActions.ts';
import { PageStatic } from './PageStatic.tsx';

/** The page menu: exports built on the shared helpers, publishing to the repository, a subpage, deleting. */
export function PageMenu({ doc, onAddSummary }: { doc: Document; onAddSummary: () => void }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  // Exports read the stored page: whatever was typed in the last moment is on the server within 400 ms.
  const current = () => getState().model.documents.find((d) => d.id === doc.id) ?? doc;
  const run = (what: string, job: () => Promise<unknown> | void) =>
    void Promise.resolve()
      .then(job)
      .catch((err: unknown) => toast({ tone: 'error', text: `${what} failed`, detail: err instanceof Error ? err.message : undefined }));
  return (
    <>
      <button ref={anchor} type="button" className="icon-btn page-menu-btn" aria-label="Page actions" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen(true)}>
        <Ellipsis size={16} strokeWidth={1.7} />
      </button>
      {open && (
        <Menu
          anchor={anchor}
          align="end"
          onClose={() => setOpen(false)}
          items={[
            { label: 'Copy', icon: Clipboard, onSelect: () => run('Copy', () => copyRichText(<PageStatic doc={current()} />).then(() => toast({ tone: 'info', text: 'Copied, ready to paste' }))) },
            { label: 'Export HTML', icon: FileCode2, onSelect: () => run('Export', async () => downloadHtml(current().id, await renderStaticHtml(<PageStatic doc={current()} />, { title: current().name }))) },
            { label: 'Print / PDF', icon: Printer, onSelect: () => run('Print', async () => printHtml(await renderStaticHtml(<PageStatic doc={current()} />, { title: current().name }))) },
            {
              label: 'Export Markdown',
              icon: FileDown,
              onSelect: () =>
                run('Export', () => {
                  const { markdown, assets } = pageMarkdown(getState().model, current());
                  downloadMarkdown(current().id, markdown, assets);
                }),
            },
            'sep',
            { label: 'Publish this page', icon: BookUp, onSelect: () => run('Publish', () => publishPages(current())) },
            { label: 'Publish all pages', icon: FolderUp, onSelect: () => run('Publish', () => publishPages()) },
            'sep',
            ...(!doc.summary ? [{ label: 'Add summary', icon: Text, onSelect: onAddSummary }] : []),
            { label: 'New subpage', icon: FilePlus2, onSelect: () => createPage({ parent: doc.id }) },
            { label: 'Delete page', icon: Trash, danger: true, onSelect: () => void deletePage(doc) },
          ]}
        />
      )}
    </>
  );
}
