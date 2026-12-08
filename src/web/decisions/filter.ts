/**
 * What the Decisions perspective lists: the filters (status, element, text), the groups the list falls into,
 * and the per-element counts the structure canvas marks. Pure, so it is tested without a browser.
 */
import { decisionsWithin, HISTORY, NEEDS_ATTENTION } from '../../shared/decisions.ts';
import type { Decision, DecisionStatus, Model } from '../../shared/model.ts';
import { indexById } from '../../shared/projection.ts';

export type StatusFilter = 'active' | 'attention' | 'decided' | 'all';

export const STATUS_FILTERS: { id: StatusFilter; label: string; statuses: readonly DecisionStatus[] }[] = [
  { id: 'active', label: 'Active', statuses: ['open', 'assumed', 'decided'] },
  { id: 'attention', label: 'Needs attention', statuses: NEEDS_ATTENTION },
  { id: 'decided', label: 'Decided', statuses: ['decided'] },
  { id: 'all', label: 'All', statuses: ['open', 'assumed', 'decided', 'superseded', 'dropped'] },
];

export interface DecisionFilter {
  status: StatusFilter;
  /** Only decisions about this element or something inside it. */
  about?: string;
  /** Words that must all occur in the title, context, outcome or the names of the elements it is about. */
  query: string;
}

type DecisionModel = Pick<Model, 'elements' | 'decisions'>;

const statusesOf = (filter: StatusFilter) => STATUS_FILTERS.find((f) => f.id === filter)!.statuses;

/** The decisions the element and text filters keep, before the status filter. */
function narrowed(model: DecisionModel, filter: Omit<DecisionFilter, 'status'>): Decision[] {
  const base = filter.about ? decisionsWithin(model, filter.about) : model.decisions;
  const words = filter.query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return base;
  const byId = indexById(model.elements);
  return base.filter((d) => {
    const text = [d.title, d.context, d.outcome, ...d.about.map((id) => byId.get(id)?.name ?? '')].join('\n').toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** The decisions to list, and how many each status filter would show with the same element and text filters. */
export function filterDecisions(model: DecisionModel, filter: DecisionFilter): { list: Decision[]; counts: Record<StatusFilter, number> } {
  const kept = narrowed(model, filter);
  const counts = Object.fromEntries(STATUS_FILTERS.map((f) => [f.id, kept.filter((d) => f.statuses.includes(d.status)).length])) as Record<StatusFilter, number>;
  const statuses = statusesOf(filter.status);
  return { list: kept.filter((d) => statuses.includes(d.status)), counts };
}

export interface DecisionGroups {
  /** Open and assumed, newest first. */
  attention: Decision[];
  /** Decided, most recently decided first. */
  decided: Decision[];
  /** Superseded and dropped, newest first. */
  history: Decision[];
}

const when = (d: Decision) => d.decidedAt ?? d.createdAt;
const newestFirst = (a: Decision, b: Decision) => when(b).localeCompare(when(a)) || a.title.localeCompare(b.title);

export function groupDecisions(list: readonly Decision[]): DecisionGroups {
  return {
    attention: list.filter((d) => NEEDS_ATTENTION.includes(d.status)).sort(newestFirst),
    decided: list.filter((d) => d.status === 'decided').sort(newestFirst),
    history: list.filter((d) => HISTORY.includes(d.status)).sort(newestFirst),
  };
}

/** The list in the order the view shows it, for the export. */
export function inListOrder(groups: DecisionGroups): Decision[] {
  return [...groups.attention, ...groups.decided, ...groups.history];
}

/**
 * The filter widened just enough that the decision is listed: a decision opened from elsewhere must never be
 * selected while hidden. Returns the same object when it is listed already.
 */
export function revealIn(filter: DecisionFilter, decision: Decision, model: DecisionModel): DecisionFilter {
  let next = filter;
  if (!statusesOf(next.status).includes(decision.status)) next = { ...next, status: HISTORY.includes(decision.status) ? 'all' : 'active' };
  if (next.about && !decisionsWithin(model, next.about).some((d) => d.id === decision.id)) next = { ...next, about: undefined };
  if (next.query && !narrowed(model, { query: next.query }).some((d) => d.id === decision.id)) next = { ...next, query: '' };
  return next;
}

export interface ElementDecisionMarks {
  /** Open and assumed decisions about the element or something inside it. */
  attention: Decision[];
  /** Decided ones. */
  decided: Decision[];
}

/**
 * Per element, the decisions that still apply about it or anything inside it, counted once per element even when a
 * decision is about several of its descendants. One pass over the decisions; elements without any are absent.
 */
export function decisionMarks(model: DecisionModel): Map<string, ElementDecisionMarks> {
  const byId = indexById(model.elements);
  const out = new Map<string, ElementDecisionMarks>();
  for (const decision of model.decisions) {
    const attention = NEEDS_ATTENTION.includes(decision.status);
    if (!attention && decision.status !== 'decided') continue;
    const reached = new Set<string>();
    for (const id of decision.about) {
      let current = byId.get(id);
      while (current && !reached.has(current.id)) {
        reached.add(current.id);
        current = current.parentId ? byId.get(current.parentId) : undefined;
      }
    }
    for (const id of reached) {
      const marks = out.get(id) ?? { attention: [], decided: [] };
      (attention ? marks.attention : marks.decided).push(decision);
      out.set(id, marks);
    }
  }
  return out;
}

/** The tooltip of an element's decision mark: the counts, then up to five titles, those that need attention first. */
export function marksTip(marks: ElementDecisionMarks): string {
  const { attention, decided } = marks;
  const counts = [attention.length ? `${attention.length} ${attention.length === 1 ? 'needs' : 'need'} attention` : '', decided.length ? `${decided.length} decided` : '']
    .filter(Boolean)
    .join(', ');
  const all = [...attention, ...decided];
  const titles = all.slice(0, 5).map((d) => `• ${d.title}`);
  return [counts, ...titles, ...(all.length > 5 ? [`and ${all.length - 5} more`] : [])].join('\n');
}
