/**
 * What the Decisions perspective lists: the filters (status, element, text), the groups the list falls into,
 * and the per-element counts the structure canvas marks. Pure, so it is tested without a browser.
 */
import { DECISION_STATUS_LABEL, DECISION_STATUS_MEANING, decisionsWithin, HISTORY, NEEDS_ATTENTION } from '../../shared/decisions.ts';
import type { Decision, DecisionStatus, Model } from '../../shared/model.ts';
import { indexById } from '../../shared/projection.ts';

/** What the status chips of the filter bar toggle: each status that still applies, and the history as one. */
export type StatusChip = 'open' | 'assumed' | 'decided' | 'history';

export const STATUS_CHIPS: { id: StatusChip; label: string; glyph: DecisionStatus; statuses: readonly DecisionStatus[]; meaning: string }[] = [
  { id: 'open', label: 'Open', glyph: 'open', statuses: ['open'], meaning: DECISION_STATUS_MEANING.open },
  { id: 'assumed', label: 'Assumed', glyph: 'assumed', statuses: ['assumed'], meaning: DECISION_STATUS_MEANING.assumed },
  { id: 'decided', label: 'Decided', glyph: 'decided', statuses: ['decided'], meaning: DECISION_STATUS_MEANING.decided },
  { id: 'history', label: 'History', glyph: 'superseded', statuses: HISTORY, meaning: 'Superseded or dropped: replaced by a later decision, or no longer relevant.' },
];

/** What still applies: everything but the history. */
export const DEFAULT_STATUS_CHIPS: readonly StatusChip[] = ['open', 'assumed', 'decided'];

export const chipOf = (status: DecisionStatus): StatusChip => STATUS_CHIPS.find((c) => c.statuses.includes(status))!.id;

/** The chips of what needs attention (open and assumed): one framed group in the filter bar and one section in the list. */
export const ATTENTION_CHIPS: readonly StatusChip[] = ['open', 'assumed'];

const sameChips = (a: readonly StatusChip[], b: readonly StatusChip[]) => a.length === b.length && a.every((c) => b.includes(c));

/** Whether the chips show exactly what needs attention, nothing more. */
export const isAttentionOnly = (statuses: readonly StatusChip[]) => sameChips(statuses, ATTENTION_CHIPS);

/** One chip on or off; the chips stay in their bar order. */
export function toggleChip(statuses: readonly StatusChip[], chip: StatusChip): StatusChip[] {
  return statuses.includes(chip) ? statuses.filter((c) => c !== chip) : STATUS_CHIPS.map((c) => c.id).filter((c) => c === chip || statuses.includes(c));
}

/** The "Needs attention" label: shows only what needs attention, or, when it already does, the default chips again. */
export function toggleAttention(statuses: readonly StatusChip[]): StatusChip[] {
  return [...(isAttentionOnly(statuses) ? DEFAULT_STATUS_CHIPS : ATTENTION_CHIPS)];
}

/** How many decisions need attention under the element and text filters. */
export const attentionCount = (counts: Record<StatusChip, number>) => ATTENTION_CHIPS.reduce((n, c) => n + counts[c], 0);

export interface DecisionFilter {
  /** The status chips that are on; their decisions are listed. */
  statuses: readonly StatusChip[];
  /** Only decisions about this element or, unless `only`, something inside it. */
  about?: string;
  /** With `about`: only the decisions about that element itself. */
  only?: boolean;
  /** Words that must all occur in the title, context, outcome or the names of the elements it is about. */
  query: string;
}

type DecisionModel = Pick<Model, 'elements' | 'decisions'>;

/** The decisions the element and text filters keep, before the status filter. */
function narrowed(model: DecisionModel, filter: Omit<DecisionFilter, 'statuses'>): Decision[] {
  const { about } = filter;
  const base = !about ? model.decisions : filter.only ? model.decisions.filter((d) => d.about.includes(about)) : decisionsWithin(model, about);
  const words = filter.query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return base;
  const byId = indexById(model.elements);
  return base.filter((d) => {
    const text = [d.title, d.context, d.outcome, ...d.about.map((id) => byId.get(id)?.name ?? '')].join('\n').toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

const shownBy = (statuses: readonly StatusChip[]) => (d: Decision) => statuses.includes(chipOf(d.status));

export interface FilteredDecisions {
  /** The decisions to list. */
  list: Decision[];
  /** Per status chip, how many decisions it would list with the same element and text filters. */
  counts: Record<StatusChip, number>;
  /** With an element filter: how many the list holds about the element itself and including what is inside it. */
  scope?: { only: number; inside: number };
}

export function filterDecisions(model: DecisionModel, filter: DecisionFilter): FilteredDecisions {
  const kept = narrowed(model, filter);
  const counts = Object.fromEntries(STATUS_CHIPS.map((c) => [c.id, kept.filter((d) => c.statuses.includes(d.status)).length])) as Record<StatusChip, number>;
  const shown = shownBy(filter.statuses);
  const scope = filter.about
    ? { only: narrowed(model, { ...filter, only: true }).filter(shown).length, inside: narrowed(model, { ...filter, only: false }).filter(shown).length }
    : undefined;
  return { list: kept.filter(shown), counts, scope };
}

/** The list in groups named like the status chips; superseded and dropped together as the history. */
export interface DecisionGroups {
  /** Newest first. */
  open: Decision[];
  /** Newest first. */
  assumed: Decision[];
  /** Most recently decided first. */
  decided: Decision[];
  /** Superseded and dropped, newest first. */
  history: Decision[];
}

const when = (d: Decision) => d.decidedAt ?? d.createdAt;
const newestFirst = (a: Decision, b: Decision) => when(b).localeCompare(when(a)) || a.title.localeCompare(b.title);

export function groupDecisions(list: readonly Decision[]): DecisionGroups {
  const of = (chip: StatusChip) => list.filter((d) => chipOf(d.status) === chip).sort(newestFirst);
  return { open: of('open'), assumed: of('assumed'), decided: of('decided'), history: of('history') };
}

/** The list in the order the view shows it, for the export. */
export function inListOrder(groups: DecisionGroups): Decision[] {
  return STATUS_CHIPS.flatMap((c) => groups[c.id]);
}

/**
 * The filter widened just enough that the decision is listed: a decision opened from elsewhere must never be
 * selected while hidden. Its status chip turns on; an element filter it is not about is first widened to what is
 * inside, then cleared; a text filter it does not match is cleared. Returns the same object when it is listed already.
 */
export function revealIn(filter: DecisionFilter, decision: Decision, model: DecisionModel): DecisionFilter {
  let next = filter;
  const chip = chipOf(decision.status);
  if (!next.statuses.includes(chip)) next = { ...next, statuses: STATUS_CHIPS.map((c) => c.id).filter((id) => id === chip || next.statuses.includes(id)) };
  const listed = (f: Omit<DecisionFilter, 'statuses'>) => narrowed(model, f).some((d) => d.id === decision.id);
  if (next.about && next.only && !listed({ about: next.about, only: true, query: '' })) next = { ...next, only: false };
  if (next.about && !listed({ about: next.about, query: '' })) next = { ...next, about: undefined, only: false };
  if (next.query && !listed({ query: next.query })) next = { ...next, query: '' };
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

/**
 * The tooltip of an element's decision mark: the counts in the words of the Decisions perspective, then up to five
 * titles with their status, open first, then assumed, then decided.
 */
export function marksTip(marks: ElementDecisionMarks): string {
  const { attention, decided } = marks;
  const counts = [
    attention.length ? `${attention.length} ${attention.length === 1 ? 'needs' : 'need'} attention (open or assumed)` : '',
    decided.length ? `${decided.length} decided` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const all = [...attention.filter((d) => d.status === 'open'), ...attention.filter((d) => d.status !== 'open'), ...decided];
  const titles = all.slice(0, 5).map((d) => `${DECISION_STATUS_LABEL[d.status]}: ${d.title}`);
  return [`${counts} — including inside`, ...titles, ...(all.length > 5 ? [`and ${all.length - 5} more`] : [])].join('\n');
}
