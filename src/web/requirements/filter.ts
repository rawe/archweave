import { REQUIREMENT_STATUSES, type Model, type Requirement, type RequirementStatus } from '../../shared/model.ts';
import { filterRequirements, type RecordFilter } from '../../shared/recordFilter.ts';

type RequirementModel = Pick<Model, 'elements' | 'requirements'>;
type Filter = RecordFilter<RequirementStatus>;

/** Filter counts keep the other controls in effect, so choosing the chip yields the advertised number. */
export function requirementList(model: RequirementModel, filter: Filter) {
  const matches = filterRequirements(model, { ...filter, statuses: undefined });
  const list = matches.filter((r) => !filter.statuses || filter.statuses.includes(r.status));
  list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.title.localeCompare(b.title));
  const scope = filter.about ? {
    only: filterRequirements(model, { ...filter, only: true }).length,
    inside: filterRequirements(model, { ...filter, only: false }).length,
  } : undefined;
  const counts = {
    proposed: matches.filter((r) => r.status === 'proposed').length,
    accepted: matches.filter((r) => r.status === 'accepted').length,
  };
  return { list, counts, scope };
}

/** A jump from a document, Back or a status edit should keep as much of the current list as possible. */
export function revealRequirement(model: RequirementModel, requirement: Requirement, filter: Filter): Filter {
  let next = filter;
  if (filter.statuses && !filter.statuses.includes(requirement.status)) {
    next = { ...next, statuses: REQUIREMENT_STATUSES.filter((s) => s === requirement.status || filter.statuses?.includes(s)) };
  }
  const matches = (scope: Filter) => filterRequirements({ elements: model.elements, requirements: [requirement] }, scope).length > 0;
  if (filter.about && !requirement.about.includes(filter.about)) {
    if (!matches({ about: filter.about })) next = { ...next, about: undefined, only: false };
    else if (filter.only) next = { ...next, only: false };
  }
  if (filter.query && !matches({ query: filter.query })) next = { ...next, query: '' };
  return next;
}
