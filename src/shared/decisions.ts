/**
 * Decisions: the words for their statuses, the patch both the server and the browser apply, the lookups
 * along containment, and the decision log as Markdown. Pure, shared by server and browser.
 */
import { oneLine } from './markdown.ts';
import { type Actor, Decision, type DecisionPatch, type DecisionStatus, type Element, type Model } from './model.ts';
import { ancestorsOf, descendantsOf, indexById } from './projection.ts';

export const DECISION_STATUS_LABEL: Record<DecisionStatus, string> = {
  open: 'Open',
  assumed: 'Assumed',
  decided: 'Decided',
  superseded: 'Superseded',
  dropped: 'Dropped',
};

/** What a status means, for tooltips, the guide and exports. */
export const DECISION_STATUS_MEANING: Record<DecisionStatus, string> = {
  open: 'Needs a decision. Nobody has settled this yet.',
  assumed: 'Assumed to keep going, not confirmed yet. Confirm it or change it.',
  decided: "Settled. Binding: don't ask again.",
  superseded: 'Replaced by a later decision.',
  dropped: 'No longer relevant, or the assumption was rejected.',
};

/** Statuses that wait for the human. */
export const NEEDS_ATTENTION: readonly DecisionStatus[] = ['open', 'assumed'];
/** Statuses that no longer apply; lists fold them away. */
export const HISTORY: readonly DecisionStatus[] = ['superseded', 'dropped'];

/** The heading of a decision's `outcome`: what it holds depends on the status. */
export function outcomeLabel(status: DecisionStatus): string {
  return status === 'assumed' ? 'Assumption' : 'Decision';
}

export interface DecisionPatchContext {
  /** The decision's id: the existing one's, or the one chosen for a new decision. */
  id: string;
  /** Recorded as `author` on a new decision. */
  actor: Actor;
  /** ISO time for `createdAt` and `decidedAt`. */
  now: string;
}

export interface DecisionPatchResult {
  decision?: Decision;
  errors: string[];
}

/**
 * Applies one decision patch (see `DecisionPatch`): `about`, then `removeAbout`, then `addAbout`, duplicates dropped;
 * `supersededBy` sets the status `superseded` unless the patch names another status, which is an error; a status
 * other than `superseded` clears `supersededBy`; `decidedAt` is set when the status becomes `decided` and dropped
 * when it becomes `open` or `assumed`. Whether `about` and `supersededBy` name existing items is the caller's check.
 */
export function applyDecisionPatch(existing: Decision | undefined, patch: DecisionPatch, ctx: DecisionPatchContext): DecisionPatchResult {
  const at = `decision \`${ctx.id}\``;
  const { id: _id, about: fullAbout, addAbout, removeAbout, supersededBy, ...fields } = patch;
  if (!existing && !patch.title) return { errors: [`${at}: a new decision needs \`title\`.`] };
  const errors: string[] = [];

  let about = fullAbout ?? existing?.about ?? [];
  for (const id of removeAbout ?? []) {
    if (!about.includes(id)) {
      const hint = about.length ? ` It is about ${about.map((a) => `\`${a}\``).join(', ')}.` : ' It is about no element.';
      errors.push(`${at}: removeAbout: \`${id}\` is not in \`about\`.${hint}`);
    }
    about = about.filter((a) => a !== id);
  }
  about = [...new Set([...about, ...(addAbout ?? [])])];

  let status = patch.status ?? existing?.status ?? 'open';
  let successor = existing?.supersededBy;
  if (supersededBy === null) successor = undefined;
  else if (supersededBy !== undefined) {
    if (supersededBy === ctx.id) errors.push(`${at}: a decision cannot supersede itself.`);
    if (patch.status === undefined) status = 'superseded';
    else if (patch.status !== 'superseded') {
      errors.push(`${at}: \`supersededBy\` makes the status "superseded", but the patch says "${patch.status}". Leave \`status\` out or set it to "superseded".`);
    }
    successor = supersededBy;
  }
  if (status !== 'superseded') successor = undefined;

  let decidedAt = existing?.decidedAt;
  if (status === 'decided' && existing?.status !== 'decided') decidedAt = ctx.now;
  else if (status === 'open' || status === 'assumed') decidedAt = undefined;

  const parsed = Decision.safeParse({
    ...existing,
    ...definedOnly(fields),
    id: ctx.id,
    status,
    about,
    supersededBy: successor,
    author: existing?.author ?? ctx.actor,
    createdAt: existing?.createdAt ?? ctx.now,
    decidedAt,
  });
  if (!parsed.success) errors.push(`${at}: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  if (errors.length || !parsed.success) return { errors };
  return { decision: definedOnly(parsed.data) as Decision, errors };
}

/**
 * A decision after removals: without `supersededBy` when that decision is gone (the status stays), and without
 * removed elements in `about`. When that removes every element it was about, it moves to the nearest surviving
 * ancestor of each, so a local decision stays local; only one about top-level elements becomes project-wide.
 * `elements` is the model before the removal. The same object when nothing changes.
 */
export function withoutRemoved(
  decision: Decision,
  gone: { decisions: ReadonlySet<string>; elements: ReadonlySet<string> },
  elements: readonly Pick<Element, 'id' | 'parentId'>[],
): Decision {
  let next = decision;
  if (decision.supersededBy && gone.decisions.has(decision.supersededBy)) {
    const { supersededBy: _gone, ...rest } = decision;
    next = rest;
  }
  if (decision.about.some((id) => gone.elements.has(id))) {
    let about = decision.about.filter((id) => !gone.elements.has(id));
    if (!about.length) {
      const parentOf = new Map(elements.map((e) => [e.id, e.parentId]));
      const survivor = (id: string | undefined): string | undefined => (id && gone.elements.has(id) ? survivor(parentOf.get(id)) : id);
      about = [...new Set(decision.about.map(survivor).filter((id): id is string => !!id))];
    }
    next = { ...next, about };
  }
  return next;
}

type DecisionModel = Pick<Model, 'elements' | 'decisions'>;

/** The decisions about an element or something inside it. */
export function decisionsWithin(model: DecisionModel, elementId: string): Decision[] {
  const subtree = new Set([elementId, ...descendantsOf(elementId, model.elements).map((e) => e.id)]);
  return model.decisions.filter((d) => d.about.some((id) => subtree.has(id)));
}

/**
 * The decisions that bind an element: those about it, those about one of its ancestors, which constrain
 * everything inside, and the project-wide ones (about no element). `on` names the nearest ancestor an inherited
 * decision is about; `projectWide` marks one about the whole project. Project-wide ones come last.
 */
export function decisionsOn(model: DecisionModel, elementId: string): { decision: Decision; on?: string; projectWide?: true }[] {
  const ancestors = ancestorsOf(elementId, indexById(model.elements)).reverse();
  const local = model.decisions.flatMap((decision) => {
    if (decision.about.includes(elementId)) return [{ decision }];
    const on = ancestors.find((a) => decision.about.includes(a.id));
    return on ? [{ decision, on: on.id }] : [];
  });
  const projectWide = model.decisions.filter((d) => !d.about.length).map((decision) => ({ decision, projectWide: true as const }));
  return [...local, ...projectWide];
}

const VIEW_ORDER: readonly DecisionStatus[] = ['decided', 'assumed', 'open'];

/** The element's `decisions` view: what applies about it and inside it, decided first, then assumed, then open; oldest first within each. */
export function elementDecisions(model: DecisionModel, elementId: string): Decision[] {
  return decisionsWithin(model, elementId)
    .filter((d) => VIEW_ORDER.includes(d.status))
    .sort((a, b) => VIEW_ORDER.indexOf(a.status) - VIEW_ORDER.indexOf(b.status) || a.createdAt.localeCompare(b.createdAt));
}

/** The names of the elements a decision is about; an id stands in for an element that is gone. */
export function aboutNames(decision: Decision, byId: ReadonlyMap<string, Element>): string[] {
  return decision.about.map((id) => byId.get(id)?.name ?? id);
}

export interface DecisionsMarkdownOptions {
  /** Default "Decisions". */
  title?: string;
  /** The level of the title heading; each decision is one level below. Default 1. */
  level?: number;
}

/**
 * A decision log in the style of architecture decision records: per decision its title, a status line with the
 * date (decided, else created) and the elements it is about, its context, its outcome and its successor.
 */
export function decisionsMarkdown(model: DecisionModel, decisions: readonly Decision[], options: DecisionsMarkdownOptions = {}): string {
  const heading = (depth: number, text: string) => `${'#'.repeat((options.level ?? 1) + depth)} ${text}`;
  const byId = indexById(model.elements);
  const titles = new Map(model.decisions.map((d) => [d.id, d.title]));
  const out = [heading(0, options.title ?? 'Decisions')];
  if (!decisions.length) out.push('_No decisions yet._');
  for (const d of decisions) {
    const about = aboutNames(d, byId);
    out.push(heading(1, oneLine(d.title)));
    out.push([`**Status:** ${DECISION_STATUS_LABEL[d.status]}`, (d.decidedAt ?? d.createdAt).slice(0, 10), about.length ? `**About:** ${about.join(', ')}` : ''].filter(Boolean).join(' · '));
    if (d.context.trim()) out.push(heading(2, 'Context'), d.context.trim());
    if (d.outcome.trim()) out.push(heading(2, outcomeLabel(d.status)), d.outcome.trim());
    if (d.supersededBy) out.push(`Superseded by: ${oneLine(titles.get(d.supersededBy) ?? d.supersededBy)}`);
  }
  return `${out.join('\n\n')}\n`;
}

function definedOnly<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>;
}
