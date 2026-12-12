/**
 * Optimistic, client-side application of a change set. Mirrors the server's
 * plain upsert semantics for immediate feedback; the server snapshot that
 * follows is always the truth.
 *
 * The UI only ever sends plain patches: full lists, never the list helpers
 * (`addCodeRefs`, `setFields`, `updateSteps`, …), which stay a convenience for
 * agents. `PlainChangeSet` makes that a type-level guarantee on the commit path.
 * Diagram, document, decision and requirement patches use the same functions as on the server
 * so they are carried as they are.
 */
import {
  Element,
  Flow,
  Relation,
  slugify,
  uniqueId,
  type ChangeSet,
  type ElementPatch,
  type FlowPatch,
  type Layout,
  type Model,
  type RelationPatch,
} from '../../shared/model.ts';
import { applyDecisionPatch, withoutRemoved } from '../../shared/decisions.ts';
import { applyDiagramPatch, unlinkLost } from '../../shared/diagram/patch.ts';
import { applyDocumentPatch } from '../../shared/docs/pages.ts';
import { applyRequirementPatch, pruneRequirementLinks } from '../../shared/requirements.ts';
import { descendantsOf } from '../../shared/projection.ts';

export interface Doc {
  model: Model;
  layout: Layout;
}

/** `T` without the keys `K`, which may not even be present as undefined. */
type Without<T, K extends PropertyKey> = Omit<T, K> & { [P in K]?: never };

export type PlainElementPatch = Without<ElementPatch, 'addCodeRefs' | 'removeCodeRefs' | 'setFields' | 'removeFields'>;
export type PlainRelationPatch = Without<RelationPatch, 'addCodeRefs' | 'removeCodeRefs'>;
export type PlainFlowPatch = Without<FlowPatch, 'updateSteps' | 'insertSteps' | 'removeSteps'>;

/** A change set as the UI sends it: plain patches only. */
export type PlainChangeSet = Omit<ChangeSet, 'elements' | 'relations' | 'flows'> & {
  elements?: PlainElementPatch[];
  relations?: PlainRelationPatch[];
  flows?: PlainFlowPatch[];
};

const RECENT_NOTE_MS = 60_000;

export function applyLocal(doc: Doc, cs: PlainChangeSet, now = Date.now()): Doc {
  let { model, layout } = doc;

  if (cs.model) model = { ...model, ...stripUndefined(cs.model) };

  if (cs.elements?.length) {
    const elements = [...model.elements];
    const index = new Map(elements.map((el, i) => [el.id, i]));
    for (const patch of cs.elements) {
      const { addNotes, resolveNotes, parentId, ...rest } = patch;
      const at = patch.id ? index.get(patch.id) : undefined;
      let next: Element;
      if (at !== undefined) {
        next = withDefaults(Element, { ...elements[at]!, ...stripUndefined(rest) });
      } else {
        if (!patch.kind || !patch.name) continue;
        const id = patch.id ?? uniqueId(slugify(patch.name), new Set(index.keys()));
        const parsed = Element.safeParse({ status: 'planned', ...stripUndefined(rest), id });
        if (!parsed.success) continue;
        next = parsed.data;
      }
      if (parentId === null) delete next.parentId;
      else if (parentId !== undefined) next.parentId = parentId;
      if (addNotes?.length) {
        const notes = [...next.notes];
        for (const text of addNotes) {
          const duplicate = notes.some(
            (n) => n.author === 'human' && n.text === text && now - Date.parse(n.createdAt) < RECENT_NOTE_MS,
          );
          if (duplicate) continue;
          const id = uniqueId(`note-${now.toString(36)}`, new Set(notes.map((n) => n.id)));
          notes.push({ id, text, author: 'human', createdAt: new Date(now).toISOString() });
        }
        next.notes = notes;
      }
      if (resolveNotes?.length) {
        next.notes = next.notes.map((n) => (resolveNotes.includes(n.id) ? { ...n, resolved: true } : n));
      }
      if (at !== undefined) elements[at] = next;
      else {
        index.set(next.id, elements.length);
        elements.push(next);
      }
    }
    model = { ...model, elements };
  }

  if (cs.relations?.length) {
    const relations = [...model.relations];
    for (const patch of cs.relations) {
      const at = patch.id ? relations.findIndex((r) => r.id === patch.id) : -1;
      if (at >= 0) relations[at] = withDefaults(Relation, { ...relations[at]!, ...stripUndefined(patch) });
      else {
        if (!patch.from || !patch.to) continue;
        const id = patch.id ?? uniqueId(slugify(`${patch.from}-${patch.kind ?? 'uses'}-${patch.to}`), new Set(relations.map((r) => r.id)));
        const parsed = Relation.safeParse({ ...stripUndefined(patch), id });
        if (parsed.success) relations.push(parsed.data);
      }
    }
    model = { ...model, relations };
  }

  if (cs.flows?.length) {
    const flows = [...model.flows];
    for (const patch of cs.flows) {
      const at = patch.id ? flows.findIndex((f) => f.id === patch.id) : -1;
      if (at >= 0) flows[at] = withDefaults(Flow, { ...flows[at]!, ...stripUndefined(patch) });
      else {
        if (!patch.name) continue;
        const id = patch.id ?? uniqueId(slugify(patch.name), new Set(flows.map((f) => f.id)));
        const parsed = Flow.safeParse({ ...stripUndefined(patch), id });
        if (parsed.success) flows.push(parsed.data);
      }
    }
    model = { ...model, flows };
  }

  if (cs.diagrams?.length) {
    const diagrams = [...model.diagrams];
    for (const patch of cs.diagrams) {
      const at = patch.id ? diagrams.findIndex((d) => d.id === patch.id) : -1;
      if (at < 0 && !patch.name) continue;
      const id = at >= 0 ? diagrams[at]!.id : (patch.id ?? uniqueId(slugify(patch.name!), new Set(diagrams.map((d) => d.id))));
      // A patch the server will refuse is skipped: its answer is the truth.
      const { diagram } = applyDiagramPatch(diagrams[at], patch, { id, model: { ...model, diagrams } });
      if (!diagram) continue;
      if (at >= 0) diagrams[at] = diagram;
      else diagrams.push(diagram);
    }
    model = { ...model, diagrams };
  }

  if (cs.documents?.length) {
    const documents = [...model.documents];
    for (const patch of cs.documents) {
      const at = patch.id ? documents.findIndex((d) => d.id === patch.id) : -1;
      if (at < 0 && !patch.name) continue;
      const id = at >= 0 ? documents[at]!.id : (patch.id ?? uniqueId(slugify(patch.name!), new Set(documents.map((d) => d.id))));
      const { document } = applyDocumentPatch(documents[at], patch, { id });
      if (!document) continue;
      if (at >= 0) documents[at] = document;
      else documents.push(document);
    }
    model = { ...model, documents };
  }

  if (cs.decisions?.length) {
    const decisions = [...model.decisions];
    for (const patch of cs.decisions) {
      const at = patch.id ? decisions.findIndex((d) => d.id === patch.id) : -1;
      if (at < 0 && !patch.title) continue;
      const id = at >= 0 ? decisions[at]!.id : (patch.id ?? uniqueId(slugify(patch.title!), new Set(decisions.map((d) => d.id))));
      const { decision } = applyDecisionPatch(decisions[at], patch, { id, actor: 'human', now: new Date(now).toISOString() });
      if (!decision) continue;
      if (at >= 0) decisions[at] = decision;
      else decisions.push(decision);
    }
    model = { ...model, decisions };
  }

  if (cs.remove?.documents?.length) {
    // As on the server: the children of a removed page move up to the nearest parent that stays.
    const gone = new Set(cs.remove.documents);
    const byId = new Map(model.documents.map((d) => [d.id, d]));
    const kept = (id: string | undefined) => {
      while (id && gone.has(id)) id = byId.get(id)?.parent;
      return id;
    };
    model = {
      ...model,
      documents: model.documents
        .filter((d) => !gone.has(d.id))
        .map((d) => {
          if (!d.parent || !gone.has(d.parent)) return d;
          const { parent: _parent, ...rest } = d;
          const parent = kept(d.parent);
          return parent ? { ...rest, parent } : rest;
        }),
    };
  }

  const remove = cs.remove;
  if (remove?.elements?.length || remove?.relations?.length || remove?.flows?.length || remove?.diagrams?.length || remove?.decisions?.length || remove?.requirements?.length) {
    const goneElements = new Set<string>();
    for (const id of remove.elements ?? []) {
      goneElements.add(id);
      for (const d of descendantsOf(id, model.elements)) goneElements.add(d.id);
    }
    const goneRelations = new Set(remove.relations ?? []);
    const goneFlows = new Set(remove.flows ?? []);
    const goneDecisions = new Set(remove.decisions ?? []);
    const goneRequirements = new Set(remove.requirements ?? []);
    const requirements: Model['requirements'] = [];
    const removed = { elements: goneElements, decisions: goneDecisions };
    const time = new Date(now).toISOString();
    for (const r of model.requirements) {
      if (goneRequirements.has(r.id)) continue;
      const next = pruneRequirementLinks(r, removed, cs.requirements ?? [], time);
      if (!next) return doc; // The server rejects the whole edit when a requirement would lose its last target.
      requirements.push(next);
    }
    // As on the server: references to removed schemas are dropped along with them.
    const keptSchemas = (ids: string[]) => (ids.some((id) => goneElements.has(id)) ? ids.filter((id) => !goneElements.has(id)) : ids);
    model = {
      ...model,
      elements: model.elements
        .filter((el) => !goneElements.has(el.id))
        .map((el) =>
          el.fields.some((f) => f.ref && goneElements.has(f.ref))
            ? { ...el, fields: el.fields.map((f) => (f.ref && goneElements.has(f.ref) ? stripUndefined({ ...f, ref: undefined }) as typeof f : f)) }
            : el,
        ),
      relations: model.relations
        .filter((r) => !goneRelations.has(r.id) && !goneElements.has(r.from) && !goneElements.has(r.to))
        .map((r) => ({ ...r, schemaIds: keptSchemas(r.schemaIds) })),
      flows: model.flows
        .filter((f) => !goneFlows.has(f.id))
        .map((f) =>
          goneElements.size
            ? { ...f, steps: f.steps.filter((s) => !goneElements.has(s.from) && !goneElements.has(s.to)).map((s) => ({ ...s, schemaIds: keptSchemas(s.schemaIds) })) }
            : f,
        ),
      diagrams: remove.diagrams?.length ? model.diagrams.filter((d) => !remove.diagrams!.includes(d.id)) : model.diagrams,
      requirements,
      // As on the server: decisions lose removed elements from `about` (moving to the nearest remaining parent when none is left) and a removed successor from `supersededBy`.
      decisions: model.decisions.filter((d) => !goneDecisions.has(d.id)).map((d) => withoutRemoved(d, { decisions: goneDecisions, elements: goneElements }, model.elements)),
    };
    // As on the server: shapes that linked to something removed stay, with the name they showed before this change set.
    if (model.diagrams.some((d) => d.shapes.some((s) => s.link))) {
      const targets = model;
      model = { ...model, diagrams: model.diagrams.map((d) => unlinkLost(d, targets, doc.model).diagram) };
    }
    if (goneElements.size) {
      const next: Layout = {};
      for (const [key, positions] of Object.entries(layout)) {
        const kept = Object.fromEntries(Object.entries(positions).filter(([id]) => !goneElements.has(id)));
        next[key] = kept;
      }
      layout = next;
    }
  }

  if (cs.requirements?.length) {
    const requirements = [...model.requirements];
    const time = new Date(now).toISOString();
    for (const patch of cs.requirements) {
      const at = patch.id ? requirements.findIndex((r) => r.id === patch.id) : -1;
      if (at < 0 && !patch.title) continue;
      const id = patch.id ?? uniqueId(slugify(patch.title!), new Set([...requirements.map((r) => r.id), ...(remove?.requirements ?? [])]));
      const { requirement } = applyRequirementPatch(requirements[at], patch, { id, actor: 'human', now: time });
      if (!requirement) continue;
      if (at >= 0) requirements[at] = requirement;
      else requirements.push(requirement);
    }
    model = { ...model, requirements };
  }

  if (cs.layout) {
    const next: Layout = { ...layout };
    for (const [key, positions] of Object.entries(cs.layout)) {
      const canvas = { ...(next[key] ?? {}) };
      for (const [id, pos] of Object.entries(positions)) {
        if (pos) canvas[id] = { x: pos.x, y: pos.y };
        else delete canvas[id];
      }
      next[key] = canvas;
    }
    layout = next;
  }

  return { model, layout };
}

export function isLayoutOnly(cs: PlainChangeSet): boolean {
  return (
    !!cs.layout &&
    !cs.model &&
    !cs.elements?.length &&
    !cs.relations?.length &&
    !cs.flows?.length &&
    !cs.diagrams?.length &&
    !cs.documents?.length &&
    !cs.decisions?.length &&
    !cs.requirements?.length &&
    !cs.remove
  );
}

/** The patched entry with the schema's defaults filled in, as the server stores it. */
function withDefaults<T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }, value: T): T {
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : value;
}

function stripUndefined<T extends object>(obj: T): Partial<T> {
  const out: Partial<T> = {};
  for (const [k, v] of Object.entries(obj)) if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  return out;
}
