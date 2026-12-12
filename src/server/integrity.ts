import { diagramProblems } from '../shared/diagram/patch.ts';
import { documentProblems, pageTreeProblems } from '../shared/docs/pages.ts';
import type { Model } from '../shared/model.ts';

/**
 * Graph problems a schema cannot catch: duplicate ids, references to missing
 * elements, schema references to elements that are not schemas, containment cycles, and
 * diagrams that are inconsistent in themselves or link to nothing, documents with broken blocks or page trees,
 * broken decision or requirement links, and cycles of superseded decisions.
 * Returns one readable line per problem; empty when the model is consistent.
 */
export function integrityProblems(model: Model): string[] {
  const problems: string[] = [];
  const elements = new Map<string, Model['elements'][number]>();
  for (const collection of ['elements', 'relations', 'flows', 'diagrams', 'documents', 'decisions', 'requirements'] as const) {
    const seen = new Set<string>();
    for (const item of model[collection]) {
      if (seen.has(item.id)) problems.push(`duplicate ${collection.slice(0, -1)} id \`${item.id}\``);
      seen.add(item.id);
    }
  }
  for (const element of model.elements) if (!elements.has(element.id)) elements.set(element.id, element);
  const isSchema = (id: string) => elements.get(id)?.kind === 'schema';

  for (const element of model.elements) {
    if (element.parentId !== undefined && !elements.has(element.parentId)) {
      problems.push(`element \`${element.id}\`: unknown parent \`${element.parentId}\``);
    }
    const noteIds = new Set<string>();
    for (const note of element.notes) {
      if (noteIds.has(note.id)) problems.push(`element \`${element.id}\`: duplicate note id \`${note.id}\``);
      noteIds.add(note.id);
    }
    for (const field of element.fields) {
      if (field.ref && !isSchema(field.ref)) problems.push(`element \`${element.id}\` field \`${field.name}\`: ref \`${field.ref}\` is not a schema`);
    }
  }

  const reported = new Set<string>();
  for (const element of model.elements) {
    const chain = [element.id];
    let parentId = element.parentId;
    while (parentId && elements.has(parentId)) {
      if (chain.includes(parentId)) {
        const cycle = chain.slice(chain.indexOf(parentId));
        if (!cycle.some((id) => reported.has(id))) {
          cycle.forEach((id) => reported.add(id));
          problems.push(`containment cycle: ${[...cycle, parentId].map((id) => `\`${id}\``).join(' → ')}`);
        }
        break;
      }
      chain.push(parentId);
      parentId = elements.get(parentId)!.parentId;
    }
  }

  const endpoints = (where: string, from: string, to: string) => {
    if (!elements.has(from)) problems.push(`${where}: unknown element \`${from}\` in \`from\``);
    if (!elements.has(to)) problems.push(`${where}: unknown element \`${to}\` in \`to\``);
  };
  const schemaIds = (where: string, ids: string[]) => {
    for (const id of ids) if (!isSchema(id)) problems.push(`${where}: schema id \`${id}\` is not a schema`);
  };
  for (const relation of model.relations) {
    endpoints(`relation \`${relation.id}\``, relation.from, relation.to);
    schemaIds(`relation \`${relation.id}\``, relation.schemaIds);
  }
  for (const flow of model.flows) {
    flow.steps.forEach((step, i) => {
      endpoints(`flow \`${flow.id}\` step ${i + 1}`, step.from, step.to);
      schemaIds(`flow \`${flow.id}\` step ${i + 1}`, step.schemaIds);
    });
  }
  for (const diagram of model.diagrams) problems.push(...diagramProblems(diagram, model));
  // A document's links and embeds may outlive their targets (the text is the human's); its page tree may not break.
  for (const doc of model.documents) problems.push(...documentProblems(doc));
  problems.push(...pageTreeProblems(model.documents));
  problems.push(...decisionProblems(model));
  const decisionIds = new Set(model.decisions.map((d) => d.id));
  for (const requirement of model.requirements) {
    for (const id of requirement.about) if (!elements.has(id)) problems.push(`requirement \`${requirement.id}\`: unknown element \`${id}\` in \`about\``);
    for (const id of requirement.decisions) if (!decisionIds.has(id)) problems.push(`requirement \`${requirement.id}\`: unknown decision \`${id}\` in \`decisions\``);
  }
  return problems;
}

function decisionProblems(model: Model): string[] {
  const problems: string[] = [];
  const elementIds = new Set(model.elements.map((e) => e.id));
  const decisions = new Map(model.decisions.map((d) => [d.id, d]));
  for (const decision of model.decisions) {
    for (const id of decision.about) if (!elementIds.has(id)) problems.push(`decision \`${decision.id}\`: unknown element \`${id}\` in \`about\``);
    if (decision.supersededBy !== undefined && !decisions.has(decision.supersededBy)) {
      problems.push(`decision \`${decision.id}\`: unknown decision \`${decision.supersededBy}\` in \`supersededBy\``);
    }
    if (decision.supersededBy !== undefined && decision.status !== 'superseded') {
      problems.push(`decision \`${decision.id}\`: \`supersededBy\` needs the status "superseded", not "${decision.status}"`);
    }
  }
  const reported = new Set<string>();
  // Chains already walked to their end; a walk that reaches one stops there.
  const settled = new Set<string>();
  for (const decision of model.decisions) {
    const chain = [decision.id];
    const onChain = new Set(chain);
    for (let next = decision.supersededBy; next && decisions.has(next) && !settled.has(next); next = decisions.get(next)!.supersededBy) {
      if (onChain.has(next)) {
        const cycle = chain.slice(chain.indexOf(next));
        if (!cycle.some((id) => reported.has(id))) {
          cycle.forEach((id) => reported.add(id));
          problems.push(`supersede cycle: ${[...cycle, next].map((id) => `\`${id}\``).join(' → ')}`);
        }
        break;
      }
      chain.push(next);
      onChain.add(next);
    }
    chain.forEach((id) => settled.add(id));
  }
  return problems;
}
