import { childPages, movePage, type PageDrop } from '../../shared/docs/pages.ts';
import { type Document, slugify, uniqueId } from '../../shared/model.ts';
import { api } from '../api.ts';
import { confirmAction } from '../chrome/Confirm.tsx';
import { commit, getState, openDoc, setState, settleUnsaved, toast } from '../state/store.ts';

/** Creates an untitled page (under `parent`, last among its siblings) and opens it with its title ready to type. */
export function createPage({ parent, name = 'Untitled' }: { parent?: string; name?: string } = {}): string {
  const documents = getState().model.documents;
  const id = uniqueId(slugify(name === 'Untitled' ? `page-${Date.now().toString(36)}` : name), new Set(documents.map((d) => d.id)));
  const siblings = childPages(documents, parent);
  const order = Math.max(0, ...siblings.map((d) => d.order ?? 0)) + 1;
  void commit({ summary: `Added page ${name}`, documents: [{ id, name, ...(parent ? { parent } : {}), order }] });
  setState({ docTitle: undefined });
  openDoc(id);
  return id;
}

export async function deletePage(doc: Document) {
  const children = getState().model.documents.filter((d) => d.parent === doc.id).length;
  const ok = await confirmAction({
    title: `Delete ${doc.name}?`,
    body: children ? `Its ${children === 1 ? 'subpage moves' : `${children} subpages move`} up one level. Undo brings the page back.` : 'Undo brings it back.',
    confirmLabel: 'Delete',
    danger: true,
  });
  if (!ok) return;
  if (getState().docId === doc.id) openDoc(doc.parent);
  void commit({ summary: `Deleted page ${doc.name}`, remove: { documents: [doc.id] } });
}

/** Moves a page in the tree (see `movePage`); a refused or empty move sends nothing. */
export function movePageTo(doc: Document, drop: PageDrop) {
  const patches = movePage(getState().model.documents, doc.id, drop);
  if (patches?.length) void commit({ summary: `Moved page ${doc.name}`, documents: patches });
}

/** Returns false when the name, with its whitespace collapsed, is empty or unchanged. */
export function renamePage(doc: Document, name: string): boolean {
  const next = name.replace(/\s+/g, ' ').trim();
  if (!next || next === doc.name) return false;
  void commit({ summary: `Renamed page ${doc.name} to ${next}`, documents: [{ id: doc.id, name: next }] });
  return true;
}

/**
 * Writes one page, or all, as Markdown to `published/` on the server, after the typing not sent yet. Edits that
 * cannot be sent (a conflict not settled, a refusal) do not stop it: it publishes what the server has, and says so.
 */
export async function publishPages(doc?: Document) {
  const saved = await settleUnsaved();
  const { folder, pages } = await api.publish(doc?.id);
  const text = `Published ${pages} ${pages === 1 ? 'page' : 'pages'} to ${folder}`;
  toast(saved ? { tone: 'info', text } : { tone: 'error', text, detail: 'Changes on the page that are not saved yet are not included.' });
}
