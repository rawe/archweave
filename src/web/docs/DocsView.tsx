/**
 * The Docs perspective (concept A, pages): a page tree on the left and the open page in a calm, centred
 * writing column.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Ellipsis, FilePlus2, Pencil, Plus, Trash } from 'lucide-react';
import { childPages } from '../../shared/docs/pages.ts';
import type { Document } from '../../shared/model.ts';
import { Menu } from '../chrome/primitives.tsx';
import { Rail } from '../chrome/Rail.tsx';
import { cx } from '../lib/dom.ts';
import { fuzzyScore } from '../lib/fuzzy.ts';
import { openDoc, setState, useStore } from '../state/store.ts';
import { createPage, deletePage, renamePage } from './pageActions.ts';
import { PageEditor } from './PageEditor.tsx';

export function DocsView() {
  const documents = useStore((s) => s.model.documents);
  const docId = useStore((s) => s.docId);
  const railOpen = useStore((s) => s.dataRailOpen);
  const doc = documents.find((d) => d.id === docId);

  // Open the first page when none is open; the breadcrumb shows the open page's name.
  useEffect(() => {
    if (!docId && documents.length) openDoc(childPages(documents, undefined)[0]!.id);
  }, [docId, documents]);
  useEffect(() => {
    setState({ docTitle: doc?.name });
  }, [doc?.name]);

  return (
    <div className={cx('docs-view', railOpen && 'has-rail')}>
      <div className="docs-scroll">
        {doc ? (
          <PageEditor key={doc.id} doc={doc} />
        ) : (
          <div className="docs-empty">
            <p>{docId ? 'This page does not exist (any more).' : 'Pages hold what you write about the architecture, with live views of diagrams, flows and data structures. Your agent can write and edit them too.'}</p>
            <button type="button" className="btn" onClick={() => createPage()}>
              New page
            </button>
          </div>
        )}
      </div>
      <PageRail />
    </div>
  );
}

function PageRail() {
  const documents = useStore((s) => s.model.documents);
  const open = useStore((s) => s.dataRailOpen);
  const [filter, setFilter] = useState('');
  const matches = useMemo(() => {
    if (!filter.trim()) return undefined;
    return documents.filter((d) => fuzzyScore(filter, `${d.name} ${d.summary}`) >= 0).sort((a, b) => fuzzyScore(filter, b.name) - fuzzyScore(filter, a.name));
  }, [documents, filter]);
  return (
    <Rail
      open={open}
      onToggle={() => setState((s) => ({ dataRailOpen: !s.dataRailOpen }))}
      label="Pages"
      filter={filter}
      onFilter={setFilter}
      placeholder="Filter pages"
      footer={
        <button type="button" className="rail-add" onClick={() => createPage()}>
          <Plus size={14} strokeWidth={1.8} aria-hidden />
          New page
        </button>
      }
    >
      {matches ? (
        <ul className="page-tree">
          {matches.map((d) => (
            <PageItem key={d.id} doc={d} depth={0} />
          ))}
        </ul>
      ) : (
        <PageList documents={documents} parent={undefined} depth={0} />
      )}
      {!documents.length && <p className="rail-empty">No pages yet.</p>}
      {matches && !matches.length && <p className="rail-empty">No page matches.</p>}
    </Rail>
  );
}

function PageList({ documents, parent, depth }: { documents: Document[]; parent: string | undefined; depth: number }) {
  const pages = childPages(documents, parent);
  if (!pages.length) return null;
  return (
    <ul className="page-tree" role={depth ? 'group' : undefined}>
      {pages.map((d) => (
        <PageItem key={d.id} doc={d} depth={depth}>
          <PageList documents={documents} parent={d.id} depth={depth + 1} />
        </PageItem>
      ))}
    </ul>
  );
}

function PageItem({ doc, depth, children }: { doc: Document; depth: number; children?: React.ReactNode }) {
  const docId = useStore((s) => s.docId);
  const hasChildren = useStore((s) => s.model.documents.some((d) => d.parent === doc.id));
  const unseen = useStore((s) => !!s.unseen[`doc:${doc.id}`]);
  const [collapsed, setCollapsed] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [menu, setMenu] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  return (
    <li>
      <div className={cx('page-tree-row', doc.id === docId && 'is-active')} style={{ paddingLeft: depth * 14 }}>
        {hasChildren ? (
          <button type="button" className={cx('page-tree-twisty', !collapsed && 'is-open')} aria-label={collapsed ? `Show pages in ${doc.name}` : `Hide pages in ${doc.name}`} aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>
            <ChevronRight size={13} strokeWidth={1.8} aria-hidden />
          </button>
        ) : (
          <span className="page-tree-twisty" aria-hidden />
        )}
        {renaming ? (
          <input
            className="rail-new"
            autoFocus
            defaultValue={doc.name}
            aria-label="Page name"
            onBlur={(e) => {
              renamePage(doc, e.target.value);
              setRenaming(false);
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') setRenaming(false);
            }}
          />
        ) : (
          <button
            type="button"
            className={cx('rail-item', doc.id === docId && 'is-active')}
            aria-current={doc.id === docId ? 'page' : undefined}
            onClick={() => openDoc(doc.id)}
            onDoubleClick={() => setRenaming(true)}
            onKeyDown={(e) => {
              if (e.key === 'F2') setRenaming(true);
            }}
          >
            <span className="rail-item-name">{doc.name}</span>
            {unseen && <span className="dot-agent" aria-label="Changed by the agent" />}
          </button>
        )}
        <button ref={more} type="button" className="page-tree-more" aria-label={`Actions for ${doc.name}`} aria-haspopup="menu" onClick={() => setMenu(true)}>
          <Ellipsis size={14} strokeWidth={1.7} aria-hidden />
        </button>
        {menu && (
          <Menu
            anchor={more}
            align="end"
            onClose={() => setMenu(false)}
            items={[
              { label: 'New subpage', icon: FilePlus2, onSelect: () => (setCollapsed(false), createPage({ parent: doc.id })) },
              { label: 'Rename', icon: Pencil, keys: 'F2', onSelect: () => setRenaming(true) },
              'sep',
              { label: 'Delete page', icon: Trash, danger: true, onSelect: () => void deletePage(doc) },
            ]}
          />
        )}
      </div>
      {!collapsed && children}
    </li>
  );
}
