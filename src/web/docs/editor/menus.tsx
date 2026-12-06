/**
 * The editor's floating parts: the slash menu, the selection bubble and the target picker at the caret.
 */
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import type { Editor } from '@tiptap/core';
import { BubbleMenu } from '@tiptap/react/menus';
import { ArrowUpRight, Bold, Code, FileText, Italic, Link2, Link2Off, Quote } from 'lucide-react';
import { describeRef, type ItemRef, parseRef } from '../../../shared/docs/refs.ts';
import type { DocRef } from '../../../shared/model.ts';
import { cx } from '../../lib/dom.ts';
import { useStore } from '../../state/store.ts';
import { openRef } from '../openRef.ts';
import { TargetPicker, type TargetEntry } from '../TargetPicker.tsx';
import { type PickRequest, slashStore } from './slash.ts';

const ICON = { size: 14, strokeWidth: 1.8, 'aria-hidden': true } as const;

export function SlashMenu() {
  const s = useSyncExternalStore(slashStore.subscribe, slashStore.get);
  const listRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    listRef.current?.querySelector('.is-active')?.scrollIntoView({ block: 'nearest' });
  }, [s.active]);
  if (!s.open || !s.rect) return null;
  const below = s.rect.bottom + 320 < window.innerHeight;
  const style = { left: Math.min(s.rect.left, window.innerWidth - 268), ...(below ? { top: s.rect.bottom + 6 } : { bottom: window.innerHeight - s.rect.top + 6 }) };
  let lastGroup = '';
  return createPortal(
    <div ref={listRef} className="slash-menu" style={style} role="listbox" aria-label="Insert">
      {!s.items.length && <p className="slash-empty">Nothing matches</p>}
      {s.items.map((item, i) => {
        const head = item.group !== lastGroup ? item.group : '';
        lastGroup = item.group;
        return (
          <div key={item.id}>
            {head && <div className="slash-group">{head === 'Model' ? 'From the model' : 'Blocks'}</div>}
            <button
              type="button"
              role="option"
              aria-selected={i === s.active}
              className={cx('slash-item', i === s.active && 'is-active')}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => slashStore.set({ active: i })}
              onClick={() => s.choose?.(item)}
            >
              <span>{item.label}</span>
              {item.hint && <span className="slash-hint">{item.hint}</span>}
            </button>
          </div>
        );
      })}
    </div>,
    document.body,
  );
}

/** The other pages, as extra entries of the target picker. */
export function usePageEntries(exceptId?: string): TargetEntry[] {
  const documents = useStore((s) => s.model.documents);
  return useMemo(
    () => documents.filter((d) => d.id !== exceptId).map((d) => ({ ref: { type: 'doc' as const, id: d.id }, label: d.name, detail: d.summary || undefined, icon: <FileText size={13} strokeWidth={1.6} aria-hidden />, group: 'Pages' })),
    [documents, exceptId],
  );
}

/** The target picker, anchored at a screen point (the caret or the selection). */
export function PickerAt({ request, pages, onPick, onClose }: { request: PickRequest; pages: TargetEntry[]; onPick: (ref: ItemRef) => void; onClose: () => void }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => setReady(true), []);
  const placeholder = request.mode === 'embed' ? 'Find what to show…' : request.mode === 'source' ? 'Find the source of this block…' : 'Link to an element, flow, page…';
  return (
    <>
      {createPortal(<span ref={anchor} className="picker-anchor" style={{ left: request.at.x, top: request.at.y }} />, document.body)}
      {ready && <TargetPicker anchor={anchor} types={request.types} elements={request.elements} extra={request.mode === 'embed' ? undefined : pages} placeholder={placeholder} onPick={onPick} onClose={onClose} />}
    </>
  );
}

/**
 * The selection bubble: bold, italic, code, link and "Add source" over a selection; over a link with the caret
 * in it, where it goes and the way there.
 */
export function Bubble({ editor, ask }: { editor: Editor; ask: (request: Omit<PickRequest, 'at'>) => void }) {
  return (
    <BubbleMenu
      editor={editor}
      className="page-bubble"
      options={{ placement: 'top', offset: 8 }}
      shouldShow={({ editor: e, state }) => {
        if (!e.isEditable || !e.isFocused) return false;
        const { selection } = state;
        if (selection.empty) return e.isActive('link');
        if (!('$anchorCell' in selection) && selection.content().content.firstChild?.type.name === 'embed') return false;
        return !state.doc.resolve(selection.from).parent.type.spec.code;
      }}
    >
      <BubbleBody editor={editor} ask={ask} />
    </BubbleMenu>
  );
}

function BubbleBody({ editor, ask }: { editor: Editor; ask: (request: Omit<PickRequest, 'at'>) => void }) {
  const [, force] = useState(0);
  useLayoutEffect(() => {
    const update = () => force((n) => n + 1);
    editor.on('selectionUpdate', update);
    editor.on('transaction', update);
    return () => {
      editor.off('selectionUpdate', update);
      editor.off('transaction', update);
    };
  }, [editor]);
  const model = useStore((s) => s.model);
  const href = editor.getAttributes('link').href as string | undefined;
  const ref = href ? parseRef(href) : undefined;

  if (editor.state.selection.empty && href) {
    const info = ref ? describeRef(model, ref, (id) => model.documents.find((d) => d.id === id)) : undefined;
    return (
      <div className="page-bubble-link">
        <span className={cx('page-bubble-target', info && !info.exists && 'is-missing')}>{info ? (info.exists ? `${info.name} · ${info.label}` : `Missing ${info.label}: ${ref!.id}`) : href}</span>
        {(info?.exists || !ref) && (
          <button type="button" className="page-bubble-btn" onMouseDown={(e) => e.preventDefault()} onClick={() => (ref ? openRef(ref) : window.open(href, '_blank', 'noopener'))}>
            <ArrowUpRight {...ICON} />
            Open
          </button>
        )}
        <button type="button" className="page-bubble-btn" aria-label="Remove link" title="Remove link" onMouseDown={(e) => e.preventDefault()} onClick={() => editor.chain().focus().extendMarkRange('link').unsetLink().run()}>
          <Link2Off {...ICON} />
        </button>
      </div>
    );
  }

  const mark = (name: 'bold' | 'italic' | 'code', label: string, Icon: typeof Bold, keys: string) => (
    <button
      type="button"
      className={cx('page-bubble-btn', editor.isActive(name) && 'is-on')}
      aria-label={label}
      aria-pressed={editor.isActive(name)}
      title={`${label} ${keys}`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => editor.chain().focus().toggleMark(name).run()}
    >
      <Icon {...ICON} />
    </button>
  );
  const { from, to } = editor.state.selection;
  return (
    <div className="page-bubble-row">
      {mark('bold', 'Bold', Bold, '⌘B')}
      {mark('italic', 'Italic', Italic, '⌘I')}
      {mark('code', 'Code', Code, '⌘E')}
      <span className="page-bubble-sep" />
      <button type="button" className={cx('page-bubble-btn', 'is-wide', !!href && 'is-on')} title="Link ⌘K" onMouseDown={(e) => e.preventDefault()} onClick={() => ask({ mode: 'link', range: { from, to } })}>
        <Link2 {...ICON} />
        Link
      </button>
      <button type="button" className="page-bubble-btn is-wide" title="Add source ⇧⌘K" onMouseDown={(e) => e.preventDefault()} onClick={() => ask({ mode: 'source', range: { from, to } })}>
        <Quote {...ICON} />
        Add source
      </button>
    </div>
  );
}

/** Inserts or applies a link to `ref` over `range`; an empty range gets the item's current name as its text. */
export function insertLink(editor: Editor, ref: ItemRef, range: { from: number; to: number }, name: string) {
  const href = `archweave:${ref.type}/${encodeURIComponent(ref.id)}`;
  if (range.from === range.to) {
    editor
      .chain()
      .focus()
      .insertContentAt(range.from, [
        { type: 'text', text: name, marks: [{ type: 'link', attrs: { href } }] },
        { type: 'text', text: ' ' },
      ])
      .run();
  } else editor.chain().focus().setTextSelection(range).setLink({ href }).setTextSelection(range.to).run();
}

/** Adds `ref` to the sources of the block holding `pos`. */
export function addSource(editor: Editor, pos: number, ref: DocRef) {
  const $pos = editor.state.doc.resolve(pos);
  if ($pos.depth < 1) return;
  const at = $pos.before(1);
  const node = editor.state.doc.nodeAt(at);
  if (!node) return;
  const sources = (node.attrs.sources as DocRef[] | null) ?? [];
  if (sources.some((s) => s.type === ref.type && s.id === ref.id)) return;
  editor.view.dispatch(editor.state.tr.setNodeAttribute(at, 'sources', [...sources, ref]));
  editor.commands.focus();
}
