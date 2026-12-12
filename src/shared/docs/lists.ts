/** The live data used by the list editor and both document exporters. */
import { DECISION_STATUS_LABEL } from '../decisions.ts';
import { DocList, type DocRef, type Model, type Requirement, type Decision } from '../model.ts';
import { filterDecisionRecords, filterRequirements } from '../recordFilter.ts';
import { REQUIREMENT_STATUS_LABEL } from '../requirements.ts';

export const LIST_LABEL = { decisions: 'Decisions', requirements: 'Requirements' };
export const RECORD_STATUS_LABEL = { ...DECISION_STATUS_LABEL, ...REQUIREMENT_STATUS_LABEL };

/** A missing pinned entry keeps its place and id so a reader can see what changed. */
export function listRows(model: Model, list: DocList) {
  const byId = new Map(model.elements.map((e) => [e.id, e.name]));
  const row = (entry: Requirement | Decision) => ({
    id: entry.id,
    missing: false,
    title: entry.title,
    status: RECORD_STATUS_LABEL[entry.status],
    about: entry.about.length ? entry.about.map((id) => byId.get(id) ?? id).join(', ') : 'Whole project',
  });
  if ('ids' in list) {
    const entries: (Requirement | Decision)[] = model[list.type];
    const index = new Map(entries.map((e) => [e.id, e]));
    return list.ids.map((id) => {
      const entry = index.get(id);
      return entry ? row(entry) : { id, missing: true, title: id, status: 'Missing', about: '' };
    });
  }
  return (list.type === 'requirements' ? filterRequirements(model, list.filter) : filterDecisionRecords(model, list.filter)).map(row);
}

/** References stored on the page. A live list references its scope, not every item that happens to match. */
export function embedRefs(item: DocRef | DocList): DocRef[] {
  if ('id' in item) return [item];
  if ('ids' in item) return item.ids.map((id) => ({ type: item.type === 'requirements' ? 'requirement' : 'decision', id }));
  return item.filter.about ? [{ type: 'element', id: item.filter.about }] : [];
}

export function listUri(item: DocList): string {
  const params = new URLSearchParams();
  if ('ids' in item) params.set('ids', item.ids.join(','));
  else {
    const { about, only, query, statuses } = item.filter;
    if (about) params.set('about', about);
    if (only !== undefined) params.set('only', String(only));
    if (query !== undefined) params.set('query', query);
    if (statuses) params.set('statuses', statuses.join(','));
  }
  return `archweave:${item.type}${params.size ? '?' + params.toString().replaceAll('%2C', ',') : ''}`;
}

/** Keep malformed filters as ordinary Markdown instead of silently turning them into a project-wide list. */
export function parseListUri(uri: string): DocList | undefined {
  const match = /^archweave:(requirements|decisions)(?:\?(.*))?$/.exec(uri);
  if (!match) return undefined;
  const type = match[1];
  const params = new URLSearchParams(match[2]);
  if (new Set(params.keys()).size !== params.size) return undefined;
  const { ids, only, statuses, ...fields } = Object.fromEntries(params);
  if (ids !== undefined && params.size !== 1) return undefined;
  if (only !== undefined && only !== 'true' && only !== 'false') return undefined;
  const filter = {
    ...fields,
    ...(only !== undefined && { only: only === 'true' }),
    ...(statuses !== undefined && { statuses: statuses ? statuses.split(',') : [] }),
  };
  const result = DocList.safeParse(ids === undefined ? { type, filter } : { type, ids: ids.split(',') });
  return result.success ? result.data : undefined;
}
