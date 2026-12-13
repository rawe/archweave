/**
 * Narrowing a search to one content type or one element kind: typing `:` lists what the search can be
 * narrowed to, and the choice then filters the search's own entries. It only ever hides entries, so a
 * narrowed search never offers anything the search did not offer before.
 */
import type { ElementKind } from '../../shared/model.ts';
import { KIND_LABEL } from '../../shared/labels.ts';
import { fuzzyFilter } from './fuzzy.ts';

export const NARROW_KEY = ':';

/** One group the search lists, or one element kind. */
export type Narrowing = { group: string } | { kind: ElementKind };

export interface Narrowable {
  group?: string;
  kind?: ElementKind;
}

export interface NarrowOption {
  id: string;
  label: string;
  /** The heading the option is listed under. */
  heading: string;
  narrowing: Narrowing;
}

/**
 * What these entries can be narrowed to: their groups when there are several, then the element kinds
 * among them, in `kinds` order, when there are several. Empty when there is nothing to choose.
 */
export function narrowOptions(items: readonly Narrowable[], kinds: readonly ElementKind[]): NarrowOption[] {
  const groups = [...new Set(items.flatMap((i) => (i.group ? [i.group] : [])))];
  const present = new Set(items.flatMap((i) => (i.kind ? [i.kind] : [])));
  // In a list grouped by content, schemas have their group; elsewhere they are one more kind.
  const kindList = kinds.filter((k) => present.has(k) && !(k === 'schema' && groups.length > 1));
  const out: NarrowOption[] = [];
  if (groups.length > 1) for (const group of groups) out.push({ id: `group:${group}`, label: group, heading: 'Narrow to', narrowing: { group } });
  if (kindList.length > 1) {
    const heading = groups.length > 1 ? 'Elements by kind' : 'Narrow to';
    for (const kind of kindList) out.push({ id: `kind:${kind}`, label: KIND_LABEL[kind], heading, narrowing: { kind } });
  }
  return out;
}

/** The options a `:` query asks for: under each heading the best match first; all of them, in order, for a bare `:`. */
export function matchOptions(options: readonly NarrowOption[], query: string): NarrowOption[] {
  const headings = [...new Set(options.map((o) => o.heading))];
  const matches = fuzzyFilter(options, query.slice(NARROW_KEY.length), (o) => o.label, options.length);
  return headings.flatMap((h) => matches.filter((o) => o.heading === h));
}

export function isNarrowQuery(query: string): boolean {
  return query.startsWith(NARROW_KEY);
}

export function matchesNarrowing(item: Narrowable, narrowing: Narrowing | null): boolean {
  if (!narrowing) return true;
  return 'group' in narrowing ? item.group === narrowing.group : item.kind === narrowing.kind;
}

export function narrowingLabel(narrowing: Narrowing): string {
  return 'group' in narrowing ? narrowing.group : KIND_LABEL[narrowing.kind];
}
