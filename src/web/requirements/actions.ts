import { formatRef } from '../../shared/docs/refs.ts';
import { oneLine } from '../../shared/markdown.ts';
import { slugify, uniqueId, type Requirement, type RequirementPatch } from '../../shared/model.ts';
import { requirementsMarkdown } from '../../shared/requirements.ts';
import { downloadMarkdown } from '../docs/exportHtml.ts';
import { sendCanvasCommand } from '../lib/commands.ts';
import { copyText } from '../lib/dom.ts';
import { commit, getState, selectRequirement, setPerspective, toast } from '../state/store.ts';

export function startNewRequirement() {
  setPerspective('requirements');
  setTimeout(() => sendCanvasCommand('compose'), 30);
}

export function createRequirement({ title, about }: { title: string; about?: string }): string {
  const id = uniqueId(slugify(title), new Set(getState().model.requirements.map((r) => r.id)));
  void commit({ summary: `Added requirement: ${oneLine(title).slice(0, 160)}`, requirements: [{ id, title, about: about ? [about] : [] }] });
  return id;
}

export function patchRequirement(id: string, patch: Omit<RequirementPatch, 'id'>) {
  void commit({ requirements: [{ id, ...patch }] });
}

export function deleteRequirement(requirement: Requirement) {
  if (getState().requirementId === requirement.id) selectRequirement(undefined);
  void commit({ summary: `Deleted requirement ${oneLine(requirement.title).slice(0, 160)}`, remove: { requirements: [requirement.id] } });
}

export function copyRequirementLink(requirement: Requirement) {
  const text = `[${oneLine(requirement.title).replace(/[[\]]/g, '\\$&')}](${formatRef({ type: 'requirement', id: requirement.id })})`;
  void copyText(text).then((ok) => toast(ok ? { tone: 'info', text: 'Copied a link to the requirement' } : { tone: 'error', text: 'Could not copy the link' }));
}

export function exportRequirements(list: readonly Requirement[], title?: string) {
  downloadMarkdown('requirements', requirementsMarkdown(getState().model, list, { title }), {});
}
