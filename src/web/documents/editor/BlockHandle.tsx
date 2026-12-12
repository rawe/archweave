/**
 * The quiet handle in the left margin of the hovered block: drag it to move the block (the drop itself is
 * `MoveBlocks`), click it for the block's menu.
 */
import { useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/core';
import { GripVertical, Link2 } from 'lucide-react';
import { formatLink } from '../../../shared/documents/refs.ts';
import { Menu } from '../../chrome/primitives.tsx';
import { copyText } from '../../lib/dom.ts';
import { getState, toast } from '../../state/store.ts';
import { dragBlock } from './moveBlocks.ts';

const HANDLE = 24;

interface Hovered {
  pos: number;
  top: number;
}

/** The top-level block at a pointer height (a gap counts to the block above it), the handle on its first line. */
function blockAt(editor: Editor, host: HTMLElement, y: number): Hovered | null {
  let found: { pos: number; dom: HTMLElement; rect: DOMRect } | undefined;
  editor.state.doc.forEach((_node, pos) => {
    const dom = editor.view.nodeDOM(pos) as HTMLElement | null;
    const rect = dom?.getBoundingClientRect?.();
    if (dom && rect && (!found || rect.top <= y)) found = { pos, dom, rect };
  });
  if (!found) return null;
  const line = parseFloat(getComputedStyle(found.dom).lineHeight) || HANDLE;
  return { pos: found.pos, top: found.rect.top - host.getBoundingClientRect().top + (Math.min(line, found.rect.height) - HANDLE) / 2 };
}

export function BlockHandle({ editor, docId }: { editor: Editor; docId: string }) {
  const [hovered, setHovered] = useState<Hovered | null>(null);
  const [menu, setMenu] = useState<{ block: string; at: { x: number; y: number } } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const dragging = useRef(false);

  useEffect(() => {
    const host = editor.view.dom.parentElement?.parentElement;
    if (!host) return;
    let frame = 0;
    const move = (e: MouseEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => !editor.isDestroyed && setHovered(blockAt(editor, host, e.clientY)));
    };
    const leave = () => {
      // The handle is the drag's source: removed mid-drag, the browser would not tell it the drag ended.
      if (dragging.current) return;
      cancelAnimationFrame(frame);
      setHovered(null);
    };
    // Typing moves the blocks under a resting pointer; the handle comes back with the next move.
    editor.on('update', leave);
    host.addEventListener('mousemove', move);
    host.addEventListener('mouseleave', leave);
    return () => {
      cancelAnimationFrame(frame);
      editor.off('update', leave);
      host.removeEventListener('mousemove', move);
      host.removeEventListener('mouseleave', leave);
    };
  }, [editor]);

  const startDrag = (e: React.DragEvent) => {
    const { view } = editor;
    const node = hovered && view.state.doc.nodeAt(hovered.pos);
    const dom = hovered && (view.nodeDOM(hovered.pos) as HTMLElement | null);
    if (!hovered || !node || !dom) return e.preventDefault();
    const end = dragBlock(view, hovered.pos);
    dragging.current = true;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', node.textContent);
    e.dataTransfer.setDragImage(dom, 0, 0);
    const done = () => {
      dragging.current = false;
      end();
    };
    e.currentTarget.addEventListener('dragend', done, { once: true });
  };

  if (!hovered && !menu) return null;
  return (
    <>
      {hovered && (
        <div className="block-handle" style={{ top: hovered.top }}>
          <button
            ref={button}
            type="button"
            draggable
            className="block-handle-btn"
            aria-label="Drag to move, click for options"
            title="Drag to move · click for options"
            onDragStart={startDrag}
            onClick={() => {
              const block = editor.state.doc.nodeAt(hovered.pos)?.attrs.id as string | undefined;
              const r = button.current!.getBoundingClientRect();
              if (block) setMenu({ block, at: { x: r.left, y: r.bottom + 4 } });
            }}
          >
            <GripVertical size={14} strokeWidth={1.8} aria-hidden />
          </button>
        </div>
      )}
      {menu && (
        <Menu
          at={menu.at}
          onClose={() => setMenu(null)}
          items={[{ label: 'Copy link to block', icon: Link2, onSelect: () => void copyBlockLink(docId, menu.block) }]}
        />
      )}
    </>
  );
}

/**
 * A Markdown link to the block, `[Page](archweave:doc/<page>#<block>)`, for an agent's prompt or a file; with an
 * HTML copy beside it, so pasting into a page makes it a link.
 */
async function copyBlockLink(docId: string, block: string) {
  const name = getState().model.documents.find((d) => d.id === docId)?.name ?? docId;
  const href = formatLink({ ref: { type: 'doc', id: docId }, block });
  const markdown = `[${name.replace(/[[\]\\]/g, '\\$&')}](${href})`;
  const html = `<a href="${href}">${name.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</a>`;
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([markdown], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) })]);
  } catch {
    if (!(await copyText(markdown))) return toast({ tone: 'error', text: 'Could not copy the link' });
  }
  toast({ tone: 'info', text: 'Link to block copied' });
}
