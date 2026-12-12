import type { Decision, DecisionStatus, Model, Requirement, RequirementStatus } from './model.ts';
import { descendantsOf, indexById } from './projection.ts';

/** Common to the Requirements and Decisions lists, saved document filters and MCP. Omitted statuses include all. */
export interface RecordFilter<Status extends string> {
  about?: string;
  only?: boolean;
  query?: string;
  statuses?: readonly Status[];
}

function matching<T extends Decision | Requirement>(
  elements: Model['elements'],
  records: T[],
  { about, only, query, statuses }: RecordFilter<T['status']>,
): T[] {
  const scope = about ? new Set([about, ...(only ? [] : descendantsOf(about, elements).map((e) => e.id))]) : undefined;
  const words = query?.toLowerCase().split(/\s+/).filter(Boolean);
  const names = words?.length ? indexById(elements) : undefined;
  return records.filter((r) => {
    if (statuses && !statuses.includes(r.status)) return false;
    if (scope && !r.about.some((id) => scope.has(id))) return false;
    if (!names || !words) return true;
    const fields = 'context' in r ? [r.context, r.outcome] : [r.description];
    const text = [r.id, r.title, ...fields, ...r.about.map((id) => names.get(id)?.name)].join('\n').toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

export function filterRequirements(model: Pick<Model, 'elements' | 'requirements'>, filter: RecordFilter<RequirementStatus>) {
  return matching(model.elements, model.requirements, filter);
}

export function filterDecisionRecords(model: Pick<Model, 'elements' | 'decisions'>, filter: RecordFilter<DecisionStatus>) {
  return matching(model.elements, model.decisions, filter);
}
