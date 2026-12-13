/** Decision edits shared by the Decisions view and the inspectors. */
import { decisionsMarkdown } from '../../shared/decisions.ts';
import { formatRef } from '../../shared/docs/refs.ts';
import { oneLine } from '../../shared/markdown.ts';
import { slugify, uniqueId, type Decision, type DecisionPatch, type DecisionStatus } from '../../shared/model.ts';
import { downloadMarkdown } from '../docs/exportHtml.ts';
import { copyText } from '../lib/dom.ts';
import { commit, getState, selectDecision, toast } from '../state/store.ts';

/** What a new decision starts as: a question waits for an answer, a decision is settled right away. */
export type DraftKind = 'question' | 'decision';

export const DRAFT_STATUS: Record<DraftKind, DecisionStatus> = { question: 'open', decision: 'decided' };

/** Records a new decision and returns its id. `about` is the element it concerns; none for the whole project. */
export function createDecision({ title, kind, about }: { title: string; kind: DraftKind; about?: string }): string {
  const { model } = getState();
  const id = uniqueId(slugify(title), new Set(model.decisions.map((d) => d.id)));
  const word = kind === 'question' ? 'question' : 'decision';
  void commit({ summary: `Added ${word}: ${oneLine(title).slice(0, 160)}`, decisions: [{ id, title, status: DRAFT_STATUS[kind], about: about ? [about] : [] }] });
  return id;
}

/** A plain edit: without a summary the server describes it and merges quick edits into one journal entry. */
export function patchDecision(id: string, patch: Omit<DecisionPatch, 'id'>, summary?: string) {
  void commit({ summary, decisions: [{ id, ...patch }] });
}

export function deleteDecision(decision: Decision) {
  if (getState().decisionId === decision.id) selectDecision(undefined);
  void commit({ summary: `Deleted decision ${oneLine(decision.title).slice(0, 160)}`, remove: { decisions: [decision.id] } });
}

/** `[title](archweave:decision/<id>)`, for a page or a prompt. */
export function copyDecisionLink(decision: Decision) {
  const text = `[${oneLine(decision.title).replace(/[[\]]/g, '\\$&')}](${formatRef({ type: 'decision', id: decision.id })})`;
  void copyText(text).then(() => toast({ tone: 'info', text: 'Copied a link to the decision' }));
}

/** Downloads `decisions.md`, the decision log of the listed decisions. */
export function exportDecisions(decisions: readonly Decision[], title?: string) {
  downloadMarkdown('decisions', decisionsMarkdown(getState().model, decisions, { title }), {});
}
