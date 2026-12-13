import { useMemo, useState, type KeyboardEvent } from 'react';
import { ListFilter, X } from 'lucide-react';
import { KindIcon, MAP_KINDS } from '../lib/kinds.tsx';
import { GROUP_ICON } from '../lib/icons.ts';
import { cx } from '../lib/dom.ts';
import { isNarrowQuery, matchesNarrowing, matchOptions, NARROW_KEY, narrowingLabel, narrowOptions, type Narrowable, type Narrowing, type NarrowOption } from '../lib/narrow.ts';
import { Tip } from './primitives.tsx';

/** The kinds a search narrows to, in the composer's order, schemas last. */
const KINDS = [...MAP_KINDS, 'schema' as const];

/**
 * The narrowing of one search, shared by the pickers and the palette. `visible` is `items` narrowed;
 * while the query starts with `:` the search lists `options` instead of entries.
 */
export function useNarrowing<T extends Narrowable>(items: readonly T[], query: string, setQuery: (query: string) => void) {
  const all = useMemo(() => narrowOptions(items, KINDS), [items]);
  const [narrowing, setNarrowing] = useState<Narrowing | null>(null);
  const choosing = all.length > 0 && isNarrowQuery(query);
  const options = useMemo(() => (choosing ? matchOptions(all, query) : []), [choosing, all, query]);
  const visible = useMemo(() => (narrowing ? items.filter((i) => matchesNarrowing(i, narrowing)) : items), [items, narrowing]);
  return {
    /** Whether this search can be narrowed at all. */
    offered: all.length > 0,
    narrowing,
    choosing,
    options,
    visible,
    choose(option: NarrowOption) {
      setNarrowing(option.narrowing);
      setQuery('');
    },
    clear() {
      setNarrowing(null);
    },
    /** Lists the options, or stops listing them. */
    toggle() {
      setQuery(choosing ? '' : NARROW_KEY);
    },
    /** Backspace in an empty field drops the narrowing. True when the key was handled. */
    onKeyDown(e: KeyboardEvent<HTMLInputElement>): boolean {
      if (e.key === 'Backspace' && narrowing && !query) {
        e.preventDefault();
        setNarrowing(null);
        return true;
      }
      return false;
    },
  };
}

export function NarrowIcon({ narrowing, size = 13 }: { narrowing: Narrowing; size?: number }) {
  if ('kind' in narrowing) return <KindIcon kind={narrowing.kind} size={size} />;
  const Icon = GROUP_ICON[narrowing.group];
  return Icon ? <Icon size={size} strokeWidth={1.6} aria-hidden /> : null;
}

/** The chosen narrowing at the start of the search field. */
export function NarrowPill({ narrowing, onClear }: { narrowing: Narrowing; onClear: () => void }) {
  const label = narrowingLabel(narrowing);
  return (
    <span className="narrow-pill">
      <NarrowIcon narrowing={narrowing} size={12} />
      {label}
      <button type="button" aria-label={`Show more than ${label}`} onPointerDown={(e) => e.preventDefault()} onClick={onClear}>
        <X size={11} strokeWidth={2} aria-hidden />
      </button>
    </span>
  );
}

/** The visible way to narrow, for those who do not know `:` and on touch screens. */
export function NarrowButton({ active, onClick }: { active: boolean; onClick: () => void }) {
  return (
    <Tip label="Narrow to a type or kind" keys={NARROW_KEY}>
      <button
        type="button"
        className={cx('narrow-button', active && 'is-active')}
        aria-label="Narrow to a type or kind"
        aria-pressed={active}
        onPointerDown={(e) => e.preventDefault()}
        onClick={onClick}
      >
        <ListFilter size={14} strokeWidth={1.7} aria-hidden />
      </button>
    </Tip>
  );
}
