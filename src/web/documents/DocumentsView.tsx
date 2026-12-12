/**
 * The Documents view (concept A, pages): a page tree on the left and the open page in a calm, centred
 * writing column.
 */
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowLeftToLine, ArrowUp, ChevronRight, Ellipsis, FilePlus2, Pencil, Plus, Trash } from 'lucide-react';
import { childPages, movePage, type PageDrop } from '../../shared/documents/pages.ts';
import type { Document } from '../../shared/model.ts';
import { Menu, type MenuItem } from '../chrome/primitives.tsx';
import { Rail } from '../chrome/Rail.tsx';
import { cx } from '../lib/dom.ts';
import { fuzzyScore } from '../lib/fuzzy.ts';
import { getState, openDoc, setState, useStore } from '../state/store.ts';
import { createPage, deletePage, movePageTo, renamePage } from './pageActions.ts';
import { PageEditor } from './PageEditor.tsx';

export function DocumentsView() {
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
    <div className={cx('documents-view', railOpen && 'has-rail')}>
      <div className="documents-scroll">
        {doc ? (
          <PageEditor key={doc.id} doc={doc} />
        ) : (
          <div className="view-empty">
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

/** A page being dragged in the tree and where it would land; `ok` is false where the drop is refused or changes nothing. */
interface PageDrag {
  id: string;
  over?: PageDrop & { ok: boolean };
}

const PAGE_DRAG_TYPE = 'application/x-archweave-page';

/** Dragging pages in the tree; absent while the filter shows a flat list of matches. */
const PageDragContext = createContext<{ drag?: PageDrag; setDrag: (drag?: PageDrag) => void } | undefined>(undefined);

/** Where on a row the pointer is: its upper or lower edge places before or after, its middle nests. */
function dropPlace(e: React.DragEvent<HTMLElement>): PageDrop['place'] {
  const box = e.currentTarget.getBoundingClientRect();
  const y = (e.clientY - box.top) / box.height;
  return y < 0.3 ? 'before' : y > 0.7 ? 'after' : 'inside';
}

function PageRail() {
  const documents = useStore((s) => s.model.documents);
  const open = useStore((s) => s.dataRailOpen);
  const [filter, setFilter] = useState('');
  const [drag, setDrag] = useState<PageDrag>();
  const matches = useMemo(() => {
    if (!filter.trim()) return undefined;
    return documents.filter((d) => fuzzyScore(filter, `${d.name} ${d.summary}`) >= 0).sort((a, b) => fuzzyScore(filter, b.name) - fuzzyScore(filter, a.name));
  }, [documents, filter]);
  return (
    <Rail
      view="documents"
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
        <PageDragContext.Provider value={{ drag, setDrag }}>
          <div
            onDragLeave={(e) => {
              if (drag?.over && !e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag({ id: drag.id });
            }}
          >
            <PageList documents={documents} parent={undefined} depth={0} />
          </div>
        </PageDragContext.Provider>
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
  const dnd = useContext(PageDragContext);
  const drag = dnd?.drag;
  const drop = drag?.over?.ok && drag.over.target === doc.id ? drag.over.place : undefined;
  return (
    <li className={cx(drop === 'before' && 'is-drop-before', drop === 'after' && 'is-drop-after')} style={{ '--indent': `${depth * 14}px` } as React.CSSProperties}>
      <div
        className={cx('page-tree-row', doc.id === docId && 'is-active', drop === 'inside' && 'is-drop-inside', drag?.id === doc.id && 'is-dragging')}
        style={{ paddingLeft: depth * 14 }}
        draggable={!!dnd && !renaming}
        onDragStart={(e) => {
          // Only a type of our own: the editor inserts nothing for a drag without text.
          e.dataTransfer.setData(PAGE_DRAG_TYPE, doc.id);
          e.dataTransfer.effectAllowed = 'move';
          dnd?.setDrag({ id: doc.id });
        }}
        onDragOver={(e) => {
          if (!dnd || !drag) return;
          const place = dropPlace(e);
          const same = drag.over?.target === doc.id && drag.over.place === place;
          const ok = same ? drag.over!.ok : !!movePage(getState().model.documents, drag.id, { target: doc.id, place })?.length;
          if (!same) dnd.setDrag({ id: drag.id, over: { target: doc.id, place, ok } });
          if (!ok) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
        }}
        onDrop={(e) => {
          const page = drag && getState().model.documents.find((d) => d.id === drag.id);
          if (!page || !drag?.over?.ok) return;
          e.preventDefault();
          if (drag.over.place === 'inside') setCollapsed(false);
          movePageTo(page, { target: doc.id, place: drag.over.place });
          dnd?.setDrag(undefined);
        }}
        onDragEnd={() => dnd?.setDrag(undefined)}
      >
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
              ...moveItems(doc, getState().model.documents),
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

/** The menu's way to move a page, which is also the keyboard's: up and down among its siblings, out to the top level. */
function moveItems(doc: Document, documents: readonly Document[]): MenuItem[] {
  const siblings = childPages(documents, doc.parent);
  const at = siblings.findIndex((d) => d.id === doc.id);
  const prev = siblings[at - 1];
  const next = siblings[at + 1];
  const byId = new Map(documents.map((d) => [d.id, d]));
  let top = doc;
  for (let steps = 0; top.parent && byId.has(top.parent) && steps < documents.length; steps++) top = byId.get(top.parent)!;
  return [
    { label: 'Move up', icon: ArrowUp, disabled: !prev, onSelect: () => prev && movePageTo(doc, { target: prev.id, place: 'before' }) },
    { label: 'Move down', icon: ArrowDown, disabled: !next, onSelect: () => next && movePageTo(doc, { target: next.id, place: 'after' }) },
    ...(top !== doc ? [{ label: 'Move to top level', icon: ArrowLeftToLine, onSelect: () => movePageTo(doc, { target: top.id, place: 'after' }) }] : []),
  ];
}
