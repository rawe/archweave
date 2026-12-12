/**
 * One open page: its title, the block editor, the sources in the margin, conflicts, and who links here.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Editor } from '@tiptap/core';
import type { MarkdownManager } from '@tiptap/markdown';
import { EditorContent, ReactNodeViewRenderer, useEditor } from '@tiptap/react';
import { X } from 'lucide-react';
import { describeRef, formatRef, type ItemRef } from '../../shared/documents/refs.ts';
import { mentions } from '../../shared/documents/pages.ts';
import type { Document, DocRef, DocList } from '../../shared/model.ts';
import { cx } from '../lib/dom.ts';
import { docChannel } from '../state/docChannel.ts';
import { commit, getState, openDoc, setState, useStore } from '../state/store.ts';
import { RefIcon } from './embeds/EmbedFrame.tsx';
import { openRef } from './openRef.ts';
import { type Block, documentContent } from './editor/blocks.ts';
import { EmbedBlock } from './editor/EmbedBlock.tsx';
import { BlockHandle } from './editor/BlockHandle.tsx';
import { EmbedNode, schemaExtensions } from './editor/extensions.ts';
import { addSource, Bubble, insertLink, PickerAt, SlashMenu, TableBar, usePageEntries } from './editor/menus.tsx';
import { MoveBlocks } from './editor/moveBlocks.ts';
import { selectionReport } from './editor/selection.ts';
import { pageCommands, type PickRequest } from './editor/slash.ts';
import { PageSync, type SyncStatus } from './editor/sync.ts';
import type { Conflict } from './editor/syncPlan.ts';
import { ListDialog } from './editor/ListDialog.tsx';
import { PageMenu } from './PageMenu.tsx';

const SELECTION_MS = 250;

export function PageEditor({ doc }: { doc: Document }) {
  const [picker, setPicker] = useState<PickRequest | null>(null);
  // The open request, taken once: the picker closes after a pick too, and that close must not act again.
  const open = useRef<PickRequest | null>(null);
  open.current = picker;
  const take = () => {
    const request = open.current;
    open.current = null;
    setPicker(null);
    return request;
  };
  const [sync, setSync] = useState<PageSync | null>(null);
  const askRef = useRef<(request: PickRequest) => void>(() => undefined);
  askRef.current = setPicker;
  const pages = usePageEntries(doc.id);

  const editor = useEditor(
    {
      extensions: [
        ...schemaExtensions({ placeholder: true, embed: EmbedNode.extend({ addNodeView: () => ReactNodeViewRenderer(EmbedBlock) }) }),
        pageCommands((request) => askRef.current(request)),
        MoveBlocks,
      ],
      editorProps: { attributes: { class: 'page-body', 'aria-label': 'Page text', spellcheck: 'true' } },
      shouldRerenderOnTransaction: false,
      immediatelyRender: true,
    },
    [doc.id],
  );

  // Load the page into the editor once, then follow the server through PageSync.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const markdown = editor.markdown!;
    const blocks = getState().server?.model.documents.find((d) => d.id === doc.id)?.blocks ?? doc.blocks;
    editor.chain().setMeta('addToHistory', false).setMeta('remote', true).setContent(documentContent(blocks, markdown), { emitUpdate: false }).run();
    const instance = new PageSync(doc.id, editor, markdown, blocks as Block[], docChannel);
    setSync(instance);
    let selTimer: ReturnType<typeof setTimeout> | undefined;
    const report = () => {
      clearTimeout(selTimer);
      selTimer = setTimeout(() => {
        if (editor.isDestroyed || getState().docId !== doc.id) return;
        const next = selectionReport(editor, markdown, (id) => instance.shownText(id));
        if (JSON.stringify(next) !== JSON.stringify(getState().docSelection)) setState({ docSelection: next });
      }, SELECTION_MS);
    };
    const onUpdate = ({ transaction }: { transaction: { getMeta: (key: string) => unknown } }) => {
      if (!transaction.getMeta('remote')) instance.changed();
      report();
    };
    editor.on('update', onUpdate);
    editor.on('selectionUpdate', report);
    return () => {
      clearTimeout(selTimer);
      editor.off('update', onUpdate);
      editor.off('selectionUpdate', report);
      instance.close();
    };
    // The page's blocks are read once; afterwards PageSync owns the editor's content.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, doc.id]);

  // A followed link or the agent's focus_ui scrolls to a block.
  const revealToken = useStore((s) => s.revealToken);
  useEffect(() => {
    const blockId = getState().docBlockId;
    if (!editor || !blockId) return;
    const t = setTimeout(() => revealBlock(editor, blockId), 60);
    return () => clearTimeout(t);
  }, [editor, revealToken]);

  const pick = useCallback(
    (ref: ItemRef | DocList) => {
      const request = take();
      if (!editor || !request) return;
      const model = getState().model;
      if (request.mode === 'embed') {
        const node = { type: 'embed', attrs: { item: ref, view: null } };
        if (request.range) editor.chain().focus().deleteRange(request.range).run();
        const { $from } = editor.state.selection;
        // Typed into an empty paragraph: the embed takes its place; otherwise it goes below the block.
        const empty = $from.depth === 1 && $from.parent.type.name === 'paragraph' && !$from.parent.content.size;
        const at = empty ? $from.before(1) : $from.depth >= 1 ? $from.after(1) : $from.pos;
        editor.chain().focus().insertContentAt(empty ? { from: at, to: $from.after(1) } : at, node).run();
        // The caret goes to the paragraph below, so typing on does not replace the embed it would otherwise select.
        const after = at + 1;
        const next = editor.state.doc.resolve(after).nodeAfter;
        if (next?.type.name !== 'paragraph' || next.content.size) editor.chain().insertContentAt(after, { type: 'paragraph' }).run();
        editor.chain().focus().setTextSelection(after + 1).run();
        return;
      }
      if (!('id' in ref)) return;
      if (request.mode === 'source') return addSource(editor, request.range?.from ?? editor.state.selection.from, ref);
      const info = describeRef(model, ref, (id) => model.documents.find((d) => d.id === id));
      insertLink(editor, ref, request.range ?? editor.state.selection, info.name);
    },
    [editor],
  );

  const closePicker = () => {
    const request = take();
    if (!editor) return;
    // `@` cancelled: type the character after all.
    if (request?.typedAt && request.range) editor.chain().focus().insertContentAt(request.range.from, '@').run();
    else editor.commands.focus();
  };

  return (
    <article className="page" data-page={doc.id}>
      <PageHead doc={doc} editor={editor} />
      <div className="page-flow">
        <EditorContent editor={editor} />
        {editor && sync && <Margin editor={editor} sync={sync} />}
        {editor && <BlockHandle editor={editor} docId={doc.id} />}
      </div>
      <LinkedFrom docId={doc.id} />
      {editor && <Bubble editor={editor} ask={(request) => setPicker({ ...request, at: bubbleAnchor(editor) })} />}
      {editor && <TableBar editor={editor} />}
      <SlashMenu />
      {picker?.list ? (
        <ListDialog type={picker.list} onSave={pick} onClose={closePicker} />
      ) : picker && <PickerAt request={picker} pages={pages} onPick={pick} onClose={closePicker} />}
    </article>
  );
}

function bubbleAnchor(editor: Editor) {
  const c = editor.view.coordsAtPos(editor.state.selection.from);
  return { x: c.left, y: c.bottom };
}

function revealBlock(editor: Editor, blockId: string) {
  let target: HTMLElement | undefined;
  editor.state.doc.forEach((node, pos) => {
    if (!target && node.attrs.id === blockId) target = editor.view.nodeDOM(pos) as HTMLElement | undefined;
  });
  if (!target) return;
  target.scrollIntoView({ block: 'center', behavior: 'smooth' });
  target.classList.add('is-revealed');
  setTimeout(() => target?.classList.remove('is-revealed'), 1800);
}

// ─── Title ──────────────────────────────────────────────────────────────────

function PageHead({ doc, editor }: { doc: Document; editor: Editor | null }) {
  const [name, setName] = useState(doc.name);
  const ref = useRef<HTMLTextAreaElement>(null);
  const editing = useRef(false);
  useEffect(() => {
    if (!editing.current) setName(doc.name);
  }, [doc.name]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = '0';
    el.style.height = `${el.scrollHeight}px`;
  }, [name]);
  // A new page opens with its title selected.
  useEffect(() => {
    if (doc.name === 'Untitled' && !doc.blocks.length) ref.current?.select();
    // Only when a page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.id]);
  const save = () => {
    editing.current = false;
    const next = name.replace(/\s+/g, ' ').trim();
    if (!next) return setName(doc.name);
    if (next !== doc.name) void commit({ summary: `Renamed page ${doc.name} to ${next}`, documents: [{ id: doc.id, name: next }] });
  };
  return (
    <header className="page-head">
      <textarea
        ref={ref}
        className="page-title"
        value={name}
        rows={1}
        placeholder="Untitled"
        aria-label="Page title"
        maxLength={200}
        onFocus={() => (editing.current = true)}
        onChange={(e) => setName(e.target.value.replace(/\n/g, ''))}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || (e.key === 'ArrowDown' && e.currentTarget.selectionStart === name.length)) {
            e.preventDefault();
            save();
            editor?.commands.focus('start');
          }
          if (e.key === 'Escape') {
            setName(doc.name);
            e.currentTarget.blur();
          }
        }}
      />
      <PageMenu doc={doc} />
    </header>
  );
}

// ─── Margin: sources and conflicts ──────────────────────────────────────────

interface Annotated {
  id: string;
  pos: number;
  top: number;
  sources: DocRef[];
}

function Margin({ editor, sync }: { editor: Editor; sync: PageSync }) {
  const status: SyncStatus = useSyncExternalStore((l) => sync.subscribe(l), sync.getStatus);
  const [rows, setRows] = useState<Annotated[]>([]);
  useEffect(() => {
    const measure = () => {
      if (editor.isDestroyed) return;
      const host = editor.view.dom.parentElement?.parentElement;
      if (!host) return;
      const origin = host.getBoundingClientRect().top;
      const out: Annotated[] = [];
      editor.state.doc.forEach((node, pos) => {
        const sources = (node.attrs.sources as DocRef[] | null) ?? [];
        const id = node.attrs.id as string | null;
        if (!id || (!sources.length && !status.conflicts.has(id))) return;
        const dom = editor.view.nodeDOM(pos) as HTMLElement | null;
        if (!dom?.getBoundingClientRect) return;
        out.push({ id, pos, top: dom.getBoundingClientRect().top - origin, sources });
      });
      setRows((prev) => (JSON.stringify(prev) === JSON.stringify(out) ? prev : out));
    };
    measure();
    editor.on('transaction', measure);
    const observer = new ResizeObserver(measure);
    observer.observe(editor.view.dom);
    return () => {
      editor.off('transaction', measure);
      observer.disconnect();
    };
  }, [editor, status.conflicts]);

  const removeSource = (row: Annotated, ref: DocRef) =>
    editor.view.dispatch(
      editor.state.tr.setNodeAttribute(
        row.pos,
        'sources',
        row.sources.filter((s) => !(s.type === ref.type && s.id === ref.id)),
      ),
    );

  return (
    <div className="page-margin" aria-label="Sources">
      {rows.map((row) => (
        <div key={row.id} className="page-margin-row" style={{ top: row.top }}>
          {status.conflicts.has(row.id) && <ConflictCard conflict={status.conflicts.get(row.id)!} onResolve={(choice) => sync.resolve(row.id, choice)} />}
          {row.sources.map((ref) => (
            <SourceChip key={formatRef(ref)} source={ref} onRemove={() => removeSource(row, ref)} />
          ))}
        </div>
      ))}
    </div>
  );
}

function SourceChip({ source, onRemove }: { source: DocRef; onRemove: () => void }) {
  const model = useStore((s) => s.model);
  const info = describeRef(model, source, (id) => model.documents.find((d) => d.id === id));
  return (
    <span className={cx('source-chip', !info.exists && 'is-missing')}>
      <button type="button" className="source-chip-open" title={info.exists ? `Source: ${info.name}` : `Missing source: ${source.id}`} disabled={!info.exists} onClick={() => openRef(source)}>
        <RefIcon item={source} />
        <span>{info.name}</span>
      </button>
      <button type="button" className="source-chip-remove" aria-label={`Remove source ${info.name}`} onClick={onRemove}>
        <X size={11} strokeWidth={2} aria-hidden />
      </button>
    </span>
  );
}

function ConflictCard({ conflict, onResolve }: { conflict: Conflict; onResolve: (choice: 'mine' | 'theirs') => void }) {
  // A deleted block is back in the page with the agent's text, so the card only asks; "mine" deletes it again.
  const [text, mine, theirs] = conflict.deleted ? ['Changed by the agent after you deleted it.', 'Delete anyway', 'Keep it'] : ['Changed by the agent while you were typing.', 'Keep mine', 'Take theirs'];
  return (
    <div className="conflict-card" role="alert">
      <p>{text}</p>
      {!conflict.deleted && <blockquote>{conflict.theirs.md ?? 'An embed'}</blockquote>}
      <div className="conflict-actions">
        <button type="button" className="btn btn-small" onClick={() => onResolve('mine')}>
          {mine}
        </button>
        <button type="button" className="btn btn-small" onClick={() => onResolve('theirs')}>
          {theirs}
        </button>
      </div>
    </div>
  );
}

// ─── Linked from ────────────────────────────────────────────────────────────

function LinkedFrom({ docId }: { docId: string }) {
  const documents = useStore((s) => s.model.documents);
  const linking = useMemo(() => mentions(documents).get(`doc:${docId}`) ?? [], [documents, docId]);
  if (!linking.length) return null;
  return (
    <footer className="page-linked">
      <h2>Linked from</h2>
      <ul>
        {linking.map((m) => (
          <li key={m.docId}>
            <button type="button" onClick={() => (openDoc(m.docId, m.blockIds[0]), setState((s) => ({ navToken: s.navToken + 1 })))}>
              {m.name}
            </button>
          </li>
        ))}
      </ul>
    </footer>
  );
}

export type { MarkdownManager };
