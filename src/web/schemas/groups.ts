import type { Element } from '../../shared/model.ts';
import { fuzzyScore } from '../lib/fuzzy.ts';
import { scopePath, type ModelIndex } from '../state/selectors.ts';

export interface SchemaGroup {
  /** Owner element id, or '' for schemas without an owner. */
  owner: string;
  name: string;
  /** Where the owner lives, for a tooltip. */
  path: string;
  items: Element[];
}

/**
 * Schemas grouped by the element that owns them, as the rail and the
 * catalog list them: schemas without an owner first, then owners by name,
 * schemas by name inside each group. `filter` matches names and field names.
 */
export function groupSchemas(index: ModelIndex, filter = ''): SchemaGroup[] {
  const q = filter.trim();
  const list = index.schemas.filter((d) => !q || fuzzyScore(q, `${d.name} ${d.fields.map((f) => f.name).join(' ')}`) >= 0);
  const byOwner = new Map<string, Element[]>();
  for (const d of list) {
    const owner = d.parentId && index.byId.get(d.parentId) ? d.parentId : '';
    (byOwner.get(owner) ?? byOwner.set(owner, []).get(owner)!).push(d);
  }
  return [...byOwner.entries()]
    .map(([owner, items]) => {
      const el = owner ? index.byId.get(owner)! : undefined;
      return {
        owner,
        name: el ? el.name : 'Shared',
        path: el ? [scopePath(el, index), el.name].filter(Boolean).join(' › ') : 'Not owned by any element',
        items: items.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
      };
    })
    .sort((a, b) => (a.owner ? 1 : 0) - (b.owner ? 1 : 0) || a.name.localeCompare(b.name) || a.owner.localeCompare(b.owner));
}
