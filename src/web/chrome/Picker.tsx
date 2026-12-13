import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { fuzzyFilter } from '../lib/fuzzy.ts';
import { cx } from '../lib/dom.ts';
import { useDismiss } from './primitives.tsx';
import { NarrowButton, NarrowIcon, NarrowPill, useNarrowing } from './Narrow.tsx';
import type { ElementKind } from '../../shared/model.ts';

export interface PickItem {
  id: string;
  label: string;
  detail?: string;
  icon?: ReactNode;
  mono?: boolean;
  /** Items with a group are listed under its title, groups in the order they first appear in `items`. */
  group?: string;
  /** The element's kind, for an item that is an element: lets the search be narrowed to one kind. */
  kind?: ElementKind;
}

const NO_ITEMS: PickItem[] = [];

/** A small anchored search list: type to filter, arrows to move, Enter to pick, `:` to narrow to a group or kind. */
export function Picker({
  anchor,
  items,
  load,
  onPick,
  onClose,
  placeholder,
  emptyText = 'Nothing matches',
  header,
  limit = 60,
}: {
  anchor: RefObject<HTMLElement | null>;
  items?: PickItem[];
  load?: (query: string) => Promise<PickItem[]>;
  onPick: (item: PickItem) => void;
  onClose: () => void;
  placeholder: string;
  emptyText?: string;
  header?: ReactNode;
  limit?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [loaded, setLoaded] = useState<PickItem[]>([]);
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<{ left: number; top: number; width: number } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const narrow = useNarrowing(items ?? NO_ITEMS, query, setQuery);
  // Escape while choosing how to narrow only stops choosing; otherwise it closes, as does a click outside.
  useDismiss(ref, true, (reason) => (reason === 'escape' && narrow.choosing ? setQuery('') : onClose()), anchor);

  useLayoutEffect(() => {
    const r = anchor.current?.getBoundingClientRect();
    if (!r) return;
    const width = Math.max(260, Math.min(340, r.width));
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    const below = r.bottom + 6;
    const top = below + 300 > window.innerHeight ? Math.max(8, r.top - 306) : below;
    setPos({ left, top, width });
  }, [anchor]);

  useEffect(() => {
    if (!load) return;
    let live = true;
    const t = setTimeout(() => void load(query).then((r) => live && setLoaded(r), () => live && setLoaded([])), 120);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [query, load]);

  const list: PickItem[] = narrow.choosing
    ? narrow.options.map((o) => ({ id: o.id, label: o.label, icon: <NarrowIcon narrowing={o.narrowing} />, group: o.heading }))
    : load
      ? loaded
      : grouped(fuzzyFilter(narrow.visible, query, (i) => `${i.label} ${i.detail ?? ''}`, limit), narrow.visible);
  const pick = (item: PickItem) => {
    const option = narrow.choosing && narrow.options.find((o) => o.id === item.id);
    if (option) {
      narrow.choose(option);
      input.current?.focus();
      return;
    }
    onPick(item);
    onClose();
  };
  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    ref.current?.querySelector('.pick-item.is-active')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  return createPortal(
    <div ref={ref} className="popover picker" style={pos ?? { left: -9999, top: -9999 }} role="dialog" aria-label={placeholder}>
      <div className="picker-field">
        {narrow.narrowing && <NarrowPill narrowing={narrow.narrowing} onClear={narrow.clear} />}
        <input
          ref={input}
          className="picker-input"
          autoFocus
          value={query}
          placeholder={placeholder}
          onChange={(e) => setQuery(e.target.value)}
          role="combobox"
          aria-expanded
          aria-controls="picker-list"
          onKeyDown={(e) => {
            if (narrow.onKeyDown(e)) return;
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((a) => Math.min(list.length - 1, a + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              const item = list[active];
              if (item) pick(item);
            }
          }}
        />
        {narrow.offered && (
          <NarrowButton
            active={narrow.choosing}
            onClick={() => {
              narrow.toggle();
              input.current?.focus();
            }}
          />
        )}
      </div>
      {!narrow.choosing && header}
      <ul className="picker-list" id="picker-list" role="listbox">
        {list.map((item, i) => (
          <li key={item.id} role="option" aria-selected={i === active}>
            {item.group && item.group !== list[i - 1]?.group && (narrow.choosing || !narrow.narrowing) && <div className="pick-group">{item.group}</div>}
            <button
              type="button"
              className={cx('pick-item', i === active && 'is-active')}
              onPointerEnter={() => setActive(i)}
              onClick={() => pick(item)}
            >
              {item.icon}
              <span className={cx('pick-label', item.mono && 'mono')}>{item.label}</span>
              {item.detail && <span className="pick-detail">{item.detail}</span>}
            </button>
          </li>
        ))}
        {!list.length && <li className="pick-empty">{emptyText}</li>}
      </ul>
    </div>,
    document.body,
  );
}

/** Keeps the matches' order within each group and puts the groups in the order of `all`. */
function grouped(matches: PickItem[], all: readonly PickItem[]): PickItem[] {
  if (!matches.some((m) => m.group)) return matches;
  const rank = new Map<string | undefined, number>();
  for (const item of all) if (!rank.has(item.group)) rank.set(item.group, rank.size);
  return matches.map((item, i) => ({ item, i })).sort((a, b) => rank.get(a.item.group)! - rank.get(b.item.group)! || a.i - b.i).map((x) => x.item);
}
