import { oneLine } from './markdown.ts';
import { type Actor, type Model, Requirement, type RequirementPatch, type RequirementStatus } from './model.ts';
import { ancestorsOf, indexById } from './projection.ts';
import { filterRequirements } from './recordFilter.ts';

export const REQUIREMENT_STATUS_LABEL: Record<RequirementStatus, string> = { proposed: 'Proposed', accepted: 'Accepted' };

export const REQUIREMENT_STATUS_MEANING: Record<RequirementStatus, string> = {
  proposed: 'Under consideration.',
  accepted: 'Agreed as a constraint on the architecture. Implementation may still be pending.',
};

/** Shared by the optimistic editor and the store. A repeated patch must keep the original timestamp. */
export function applyRequirementPatch(
  existing: Requirement | undefined,
  patch: RequirementPatch,
  ctx: { id: string; actor: Actor; now: string },
): { requirement?: Requirement; errors: string[] } {
  const at = `requirement \`${ctx.id}\``;
  const errors: string[] = [];
  if (!existing && !patch.title) return { errors: [`${at}: a new requirement needs \`title\`.`] };

  const links = (field: 'about' | 'decisions', remove: string[] = [], add: string[] = []) => {
    const ids = new Set(patch[field] ?? existing?.[field]);
    for (const id of new Set(remove)) {
      if (!ids.delete(id)) errors.push(`${at}: \`${id}\` is not in \`${field}\`.`);
    }
    for (const id of add) ids.add(id);
    return [...ids];
  };
  const result = Requirement.safeParse({
    id: ctx.id,
    title: patch.title ?? existing?.title,
    status: patch.status ?? existing?.status,
    description: patch.description ?? existing?.description,
    about: links('about', patch.removeAbout, patch.addAbout),
    decisions: links('decisions', patch.removeDecisions, patch.addDecisions),
    author: existing?.author ?? ctx.actor,
    createdAt: existing?.createdAt ?? ctx.now,
    updatedAt: existing?.updatedAt ?? ctx.now,
  });
  if (!result.success) errors.push(`${at}: ${result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  if (!result.success || errors.length) return { errors };
  if (existing && JSON.stringify(result.data) === JSON.stringify(existing)) return { requirement: existing, errors };
  return { requirement: { ...result.data, updatedAt: ctx.now }, errors };
}

/**
 * Prune references before applying patches. Losing the final target would make the requirement
 * project-wide, so the change set must explicitly assign its scope or remove the requirement.
 */
export function pruneRequirementLinks(
  requirement: Requirement,
  gone: { elements: ReadonlySet<string>; decisions: ReadonlySet<string> },
  patches: readonly RequirementPatch[],
  now: string,
): Requirement | undefined {
  const about = requirement.about.filter((id) => !gone.elements.has(id));
  const decisions = requirement.decisions.filter((id) => !gone.decisions.has(id));
  if (about.length === requirement.about.length && decisions.length === requirement.decisions.length) return requirement;
  if (requirement.about.length && !about.length) {
    const reassigned = patches.some((p) => p.id === requirement.id && (p.about !== undefined || p.addAbout?.length));
    if (!reassigned) return undefined;
  }
  return { ...requirement, about, decisions, updatedAt: now };
}

type RequirementModel = Pick<Model, 'elements' | 'requirements'>;

/** Requirements attached to an element or anything inside it. */
export function requirementsWithin(model: RequirementModel, elementId: string): Requirement[] {
  return filterRequirements(model, { about: elementId });
}

/** What applies to this element, including requirements on its ancestors and the whole project. */
export function requirementsFor(model: RequirementModel, elementId: string): Requirement[] {
  const scope = new Set([elementId, ...ancestorsOf(elementId, indexById(model.elements)).map((e) => e.id)]);
  return model.requirements.filter((r) => !r.about.length || r.about.some((id) => scope.has(id)));
}

export function requirementsMarkdown(
  model: Pick<Model, 'elements' | 'decisions'>,
  requirements: readonly Requirement[],
  options: { title?: string; level?: number } = {},
): string {
  const heading = '#'.repeat(options.level ?? 1);
  const elements = indexById(model.elements);
  const decisions = indexById(model.decisions);
  const out = [`${heading} ${options.title ?? 'Requirements'}`];
  if (!requirements.length) out.push('_No requirements yet._');
  for (const r of requirements) {
    const targets = r.about.map((id) => oneLine(elements.get(id)?.name ?? id));
    out.push(`${heading}# ${oneLine(r.title)}`);
    out.push(`**Status:** ${REQUIREMENT_STATUS_LABEL[r.status]} · **Applies to:** ${targets.join(', ') || 'Whole project'}`);
    if (r.description?.trim()) out.push(r.description.trim());
    if (r.decisions.length) out.push(`**Related decisions:** ${r.decisions.map((id) => oneLine(decisions.get(id)?.title ?? id)).join(', ')}`);
  }
  return `${out.join('\n\n')}\n`;
}
