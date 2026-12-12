import { applyDecisionPatch, withoutRemoved } from '../shared/decisions.ts';
import { applyDiagramPatch, unlinkLost } from '../shared/diagram/patch.ts';
import { applyDocumentPatch } from '../shared/docs/pages.ts';
import { applyRequirementPatch, pruneRequirementLinks } from '../shared/requirements.ts';
import { descendantsOf } from '../shared/projection.ts';
import {
  type Actor,
  type ChangeResult,
  CODELESS_KINDS,
  ChangeSet,
  type CodeRef,
  type Decision,
  type DecisionPatch,
  type Diagram,
  type DiagramPatch,
  type Document,
  type DocumentPatch,
  Element,
  type ElementPatch,
  type Field,
  Flow,
  type FlowPatch,
  type FlowStep,
  type Layout,
  mapCanvasScope,
  type Model,
  type Note,
  Relation,
  type RelationPatch,
  type Requirement,
  type RequirementPatch,
  normalizeCodePath,
  slugify,
  uniqueId,
} from '../shared/model.ts';
import { integrityProblems } from './integrity.ts';
import { PathError } from './repo.ts';
import type { CodeAccess } from './stale.ts';
import { didYouMean } from './suggest.ts';

export class ChangeError extends Error {
  constructor(
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ChangeError';
  }
}

export type IdLists = ChangeResult['created'];

export interface Applied {
  model: Model;
  layout: Layout;
  created: IdLists;
  updated: IdLists;
  removed: IdLists;
  warnings: string[];
  modelChanged: boolean;
  layoutChanged: boolean;
}

export type Collection = keyof IdLists;
const COLLECTIONS = ['elements', 'relations', 'flows', 'diagrams', 'documents', 'decisions', 'requirements'] as const satisfies readonly Collection[];

export function parseChangeSet(input: unknown): ChangeSet {
  const parsed = ChangeSet.safeParse(input);
  if (parsed.success) return parsed.data;
  const issues = parsed.error.issues.slice(0, 10).map((issue) => `${describePath(input, issue.path)}: ${issue.message}`);
  throw new ChangeError(`Invalid change set:\n${issues.join('\n')}`, parsed.error.issues);
}

/**
 * Applies a change set to copies of model and layout. Throws ChangeError, leaving the inputs untouched.
 * With `code`, code ref paths are normalized against the repository and refs written by the change set
 * are sealed (see `CodeRef.digest`).
 */
export function applyChangeSet(base: { model: Model; layout: Layout }, changes: ChangeSet, actor: Actor, now: Date, code?: CodeAccess): Applied {
  return new Draft(base, actor, now, code).run(changes);
}

/** An id the caller wrote into this change set that must name a schema. */
interface SuppliedSchemaRef {
  where: string;
  id: string;
  what: 'schema id' | 'ref';
}

const ELEMENT_HELPERS = new Set(['id', 'addNotes', 'resolveNotes', 'addCodeRefs', 'removeCodeRefs', 'setFields', 'removeFields']);
const RELATION_HELPERS = new Set(['addCodeRefs', 'removeCodeRefs']);
const FLOW_HELPERS = new Set(['updateSteps', 'insertSteps', 'removeSteps']);
const STEP_HELPERS = new Set(['index', 'addCodeRefs', 'removeCodeRefs']);

class Draft {
  private model: Model;
  private layout: Layout;
  private elements: Map<string, Element>;
  private relations: Map<string, Relation>;
  private flows: Map<string, Flow>;
  private diagrams: Map<string, Diagram>;
  private documents: Map<string, Document>;
  private decisions: Map<string, Decision>;
  private requirements: Map<string, Requirement>;
  /** The model before this change set, for the names unlinked diagram shapes keep. */
  private base: Model;
  /** Kinds before this change set, to find elements that stopped being schemas. */
  private baseKinds: Map<string, Element['kind']>;
  private created = sets();
  private updated = sets();
  private removed = sets();
  private touched = sets();
  private supplied: SuppliedSchemaRef[] = [];
  private warnings: string[] = [];
  private errors: string[] = [];
  private metaChanged = false;
  private layoutChanged = false;

  constructor(
    base: { model: Model; layout: Layout },
    private actor: Actor,
    private now: Date,
    private code?: CodeAccess,
  ) {
    this.model = structuredClone(base.model);
    this.layout = structuredClone(base.layout);
    this.elements = new Map(this.model.elements.map((e) => [e.id, e]));
    this.relations = new Map(this.model.relations.map((r) => [r.id, r]));
    this.flows = new Map(this.model.flows.map((f) => [f.id, f]));
    this.diagrams = new Map(this.model.diagrams.map((d) => [d.id, d]));
    this.documents = new Map(this.model.documents.map((d) => [d.id, d]));
    this.decisions = new Map(this.model.decisions.map((d) => [d.id, d]));
    this.requirements = new Map(this.model.requirements.map((r) => [r.id, r]));
    this.base = base.model;
    this.baseKinds = new Map(this.model.elements.map((e) => [e.id, e.kind]));
  }

  run(changes: ChangeSet): Applied {
    this.applyMeta(changes.model);
    this.applyRemovals(changes);
    changes.elements?.forEach((patch, i) => this.upsertElement(patch, i));
    changes.relations?.forEach((patch, i) => this.upsertRelation(patch, i));
    changes.flows?.forEach((patch, i) => this.upsertFlow(patch, i));
    changes.diagrams?.forEach((patch, i) => this.upsertDiagram(patch, i));
    changes.documents?.forEach((patch, i) => this.upsertDocument(patch, i));
    changes.decisions?.forEach((patch, i) => this.upsertDecision(patch, i));
    changes.requirements?.forEach((patch, i) => this.upsertRequirement(patch, i));
    this.failOnErrors();
    this.checkElements();
    this.checkRelations();
    this.checkFlows();
    this.checkDecisions();
    this.checkSuppliedSchemas();
    this.failOnErrors();
    this.dropLostSchemas();
    this.unlinkLostShapes();
    if (changes.layout) this.applyLayout(changes.layout);

    this.model.elements = [...this.elements.values()];
    this.model.relations = [...this.relations.values()];
    this.model.flows = [...this.flows.values()];
    this.model.diagrams = [...this.diagrams.values()];
    this.model.documents = [...this.documents.values()];
    this.model.decisions = [...this.decisions.values()];
    this.model.requirements = [...this.requirements.values()];
    // The same check the store runs on load: no change set may persist a model that would not load again.
    const problems = integrityProblems(this.model);
    if (problems.length) throw new ChangeError(`Nothing was applied. The change set would leave the model inconsistent:\n${problems.slice(0, 10).map((p) => `- ${p}`).join('\n')}`, problems);
    const lists = (s: Record<Collection, Set<string>>): IdLists => ({
      elements: [...s.elements],
      relations: [...s.relations],
      flows: [...s.flows],
      diagrams: [...s.diagrams],
      documents: [...s.documents],
      decisions: [...s.decisions],
      requirements: [...s.requirements],
    });
    const created = lists(this.created);
    const updated = lists(this.updated);
    const removed = lists(this.removed);
    const modelChanged = this.metaChanged || [created, updated, removed].some((l) => COLLECTIONS.some((c) => l[c].length));
    return { model: this.model, layout: this.layout, created, updated, removed, warnings: this.warnings, modelChanged, layoutChanged: this.layoutChanged };
  }

  private failOnErrors(): void {
    if (!this.errors.length) return;
    const shown = this.errors.slice(0, 10);
    const more = this.errors.length > shown.length ? `\n…and ${this.errors.length - shown.length} more` : '';
    throw new ChangeError(`Nothing was applied.\n${shown.join('\n')}${more}`, this.errors);
  }

  private applyMeta(meta: ChangeSet['model']): void {
    if (meta?.name !== undefined && meta.name !== this.model.name) {
      this.model.name = meta.name;
      this.metaChanged = true;
    }
    if (meta?.description !== undefined && meta.description !== this.model.description) {
      this.model.description = meta.description;
      this.metaChanged = true;
    }
  }

  private applyRemovals(changes: ChangeSet): void {
    const remove = changes.remove ?? {};
    const upserted = (patches: { id?: string }[] | undefined) => new Set((patches ?? []).map((p) => p.id).filter(Boolean));
    const checkUnknown = (ids: string[] | undefined, collection: Collection, known: Map<string, { id: string; name?: string }>, singular: string) => {
      const changed = upserted(changes[collection]);
      for (const id of ids ?? []) {
        if (!known.has(id)) this.errors.push(`remove.${collection}: unknown ${singular} \`${id}\`.${didYouMean(id, known.values())}`);
        else if (changed.has(id)) this.errors.push(`${singular} \`${id}\` is both removed and changed in this change set.`);
      }
    };
    checkUnknown(remove.elements, 'elements', this.elements, 'element');
    checkUnknown(remove.relations, 'relations', this.relations, 'relation');
    checkUnknown(remove.flows, 'flows', this.flows, 'flow');
    checkUnknown(remove.diagrams, 'diagrams', this.diagrams, 'diagram');
    checkUnknown(remove.documents, 'documents', this.documents, 'document');
    checkUnknown(remove.decisions, 'decisions', titled(this.decisions.values()), 'decision');
    checkUnknown(remove.requirements, 'requirements', titled(this.requirements.values()), 'requirement');
    this.failOnErrors();

    const doomed = new Set<string>();
    for (const id of remove.elements ?? []) {
      doomed.add(id);
      for (const d of descendantsOf(id, this.model.elements)) doomed.add(d.id);
    }
    const changedElements = upserted(changes.elements);
    for (const id of doomed) {
      if (changedElements.has(id)) this.errors.push(`element \`${id}\` is removed (it is inside a removed element) and changed in this change set.`);
      this.elements.delete(id);
      this.removed.elements.add(id);
    }

    for (const relation of [...this.relations.values()]) {
      if (doomed.has(relation.from) || doomed.has(relation.to) || remove.relations?.includes(relation.id)) {
        this.relations.delete(relation.id);
        this.removed.relations.add(relation.id);
      }
    }
    for (const id of remove.flows ?? []) {
      this.flows.delete(id);
      this.removed.flows.add(id);
    }
    for (const id of remove.diagrams ?? []) {
      this.diagrams.delete(id);
      this.removed.diagrams.add(id);
    }
    // A removed page's children move up to its own parent (the nearest one that stays).
    const goneDocs = new Set(remove.documents ?? []);
    const keptParent = (id: string | undefined): string | undefined => {
      while (id && goneDocs.has(id)) id = this.documents.get(id)?.parent;
      return id;
    };
    for (const doc of [...this.documents.values()]) {
      if (goneDocs.has(doc.id) || !doc.parent || !goneDocs.has(doc.parent)) continue;
      const { parent: _parent, ...rest } = doc;
      const parent = keptParent(doc.parent);
      this.documents.set(doc.id, parent ? { ...rest, parent } : rest);
      this.markUpdated('documents', doc.id);
    }
    for (const id of goneDocs) {
      this.documents.delete(id);
      this.removed.documents.add(id);
    }
    this.removeDecisions(new Set(remove.decisions ?? []), doomed);
    this.removeRequirements(remove.requirements ?? [], changes.requirements ?? []);
    if (!doomed.size) return;
    for (const flow of [...this.flows.values()]) {
      const steps = flow.steps.filter((s) => !doomed.has(s.from) && !doomed.has(s.to));
      if (steps.length !== flow.steps.length) {
        this.flows.set(flow.id, { ...flow, steps });
        this.markUpdated('flows', flow.id);
      }
    }
    for (const canvas of Object.keys(this.layout)) {
      const scope = mapCanvasScope(canvas);
      if (scope && doomed.has(scope)) {
        delete this.layout[canvas];
        this.layoutChanged = true;
        continue;
      }
      for (const id of Object.keys(this.layout[canvas]!)) {
        if (!doomed.has(id)) continue;
        delete this.layout[canvas]![id];
        this.layoutChanged = true;
      }
      if (!Object.keys(this.layout[canvas]!).length) delete this.layout[canvas];
    }
  }

  private upsertElement(patch: ElementPatch, index: number): void {
    const where = entryLabel('elements', index, patch.id, patch.name);
    const existing = patch.id ? this.elements.get(patch.id) : undefined;
    if (!existing && !(patch.kind && patch.name)) {
      this.errors.push(
        patch.id
          ? `${where}: there is no element \`${patch.id}\`. To create it, give \`kind\` and \`name\`.${didYouMean(patch.id, this.elements.values())}`
          : `${where}: a new element needs \`kind\` and \`name\`.`,
      );
      return;
    }
    const id = existing?.id ?? patch.id ?? uniqueId(slugify(patch.name!), new Set(this.elements.keys()));
    const next: Record<string, unknown> = existing
      ? { ...existing }
      : { status: patch.status ?? this.defaultStatus(patch), notes: [] };
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined || ELEMENT_HELPERS.has(key)) continue;
      if (key === 'parentId' && value === null) delete next.parentId;
      else next[key] = value;
    }
    next.id = id;
    next.notes = this.applyNotes(where, next.notes as Note[], patch);
    next.codeRefs = this.applyCodeRefs(where, existing?.codeRefs ?? [], (next.codeRefs as CodeRef[] | undefined) ?? [], patch);
    next.fields = this.applyFields(where, (next.fields as Field[] | undefined) ?? [], patch);
    for (const field of [...(patch.fields ?? []), ...(patch.setFields ?? [])]) {
      if (field.ref) this.supplied.push({ where: `element \`${id}\` field \`${field.name}\``, id: field.ref, what: 'ref' });
    }

    const parsed = Element.safeParse(next);
    if (!parsed.success) {
      this.errors.push(`${where}: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
      return;
    }
    const element = dropUndefined(parsed.data);
    if (existing && JSON.stringify(existing) === JSON.stringify(element)) return;
    this.elements.set(id, element);
    this.touched.elements.add(id);
    if (existing) this.markUpdated('elements', id);
    else this.created.elements.add(id);
  }

  private defaultStatus(patch: ElementPatch): Element['status'] {
    if (this.actor === 'human') return 'planned';
    if (patch.kind && CODELESS_KINDS.includes(patch.kind)) return 'built';
    return patch.codeRefs?.length || patch.addCodeRefs?.length ? 'built' : 'planned';
  }

  private applyNotes(where: string, notes: Note[], patch: ElementPatch): Note[] {
    let result = notes;
    if (patch.resolveNotes?.length) {
      result = result.map((n) => (patch.resolveNotes!.includes(n.id) ? { ...n, resolved: true } : n));
      for (const id of patch.resolveNotes) {
        if (!notes.some((n) => n.id === id)) {
          const hint = notes.length ? ` Its notes are: ${notes.map((n) => `\`${n.id}\``).join(', ')}.` : ' It has no notes.';
          this.errors.push(`${where}: unknown note \`${id}\`.${hint}`);
        }
      }
    }
    for (const text of patch.addNotes ?? []) {
      const taken = new Set(result.map((n) => n.id));
      result = [...result, { id: uniqueId(`note-${result.length + 1}`, taken), text, author: this.actor, createdAt: this.now.toISOString() }];
    }
    return result;
  }

  /**
   * Writes a code ref list: normalizes paths, then applies `removeCodeRefs` and `addCodeRefs` (de-duplicated).
   * Seals, per ref written:
   * - same location and digest as a ref stored before (`previous`) → kept as is, no file read (resending a list never accepts drift);
   * - a digest otherwise → a claim that the code at the new location is the sealed text: verified against the file, an error when it is not;
   * - no digest → sealed afresh against the current file. A ref re-sent in `addCodeRefs` without a digest is always sealed afresh.
   */
  private applyCodeRefs(where: string, previous: CodeRef[], refs: CodeRef[], patch: Pick<ElementPatch, 'addCodeRefs' | 'removeCodeRefs'>): CodeRef[] {
    const stored = new Set(previous.flatMap((ref) => [sealKey(ref), sealKey({ ...ref, path: this.storedPath(ref.path) ?? ref.path })]));
    let result = refs.map((ref) => this.writeRef(where, stored, ref, true));
    for (const selector of patch.removeCodeRefs ?? []) {
      const path = this.storedPath(selector.path) ?? normalizeCodePath(selector.path);
      const matches = (r: CodeRef) =>
        r.path === path && (selector.symbol === undefined || r.symbol === selector.symbol) && (selector.startLine === undefined || r.startLine === selector.startLine);
      const kept = result.filter((r) => !matches(r));
      if (kept.length === result.length) {
        const known = result.map(describeRef);
        const hint = known.length ? ` Its code refs are: ${known.join(', ')}.` : ' It has no code refs.';
        const narrowed = [selector.symbol !== undefined ? ` and symbol \`${selector.symbol}\`` : '', selector.startLine !== undefined ? ` starting at line ${selector.startLine}` : ''].join('');
        this.errors.push(`${where}: removeCodeRefs: no code ref with path \`${path}\`${narrowed}.${hint}`);
      }
      result = kept;
    }
    for (const ref of patch.addCodeRefs ?? []) {
      const sent = this.normalizeRef(where, ref);
      if (!sent) continue;
      const at = result.findIndex((r) => sameRef(r, sent));
      if (at < 0) {
        result.push(this.writeRef(where, stored, sent, false));
        continue;
      }
      const { digest: _old, ...current } = result[at]!;
      const merged: CodeRef = { ...current, ...(sent.note !== undefined ? { note: sent.note } : {}), ...(sent.digest !== undefined ? { digest: sent.digest } : {}) };
      result[at] = this.writeRef(where, stored, merged, false);
    }
    return result;
  }

  /** One ref as stored, per the seal rules of `applyCodeRefs`. `keepUnsealed`: a ref without digest matching an unsealed stored one stays as is. */
  private writeRef(where: string, stored: Set<string>, ref: CodeRef, keepUnsealed: boolean): CodeRef {
    const keepable = keepUnsealed || ref.digest !== undefined;
    // A stored ref passing through untouched keeps its path even when it cannot be normalized any more.
    if (keepable && stored.has(sealKey(ref))) return { ...ref, path: this.storedPath(ref.path) ?? ref.path };
    const normalized = this.normalizeRef(where, ref);
    if (!normalized) return ref;
    if (keepable && stored.has(sealKey(normalized))) return normalized;
    return this.sealed(where, normalized);
  }

  /**
   * The ref with its seal: a sent digest must match the text at the ref's range (a verified move); without one
   * the ref is sealed afresh. Warns when the ref is stale already.
   */
  private sealed(where: string, ref: CodeRef): CodeRef {
    const { digest: claimed, ...bare } = ref;
    if (!this.code) return bare;
    const seal = this.code.seal(bare);
    if (claimed !== undefined && seal.digest !== claimed) {
      this.errors.push(
        `${where}: the code at ${describeRef(bare)} is not the text this link was sealed to. Send the ref without \`digest\` to seal it to the current text.`,
      );
      return ref;
    }
    if (seal.reason) this.warnings.push(`${where}: code ref ${describeRef(bare)}: ${staleWarning(bare, seal.reason)}`);
    return seal.digest ? { ...bare, digest: seal.digest } : bare;
  }

  /** The stored form of a path, repository-aware when the repository is known; undefined when it is outside the repository. */
  private storedPath(path: string): string | undefined {
    if (!this.code) return normalizeCodePath(path);
    try {
      return this.code.normalizePath(path);
    } catch (error) {
      if (error instanceof PathError) return undefined;
      throw error;
    }
  }

  /** The ref with its stored path, or undefined (and an error) when the path is outside the repository. */
  private normalizeRef(where: string, ref: CodeRef): CodeRef | undefined {
    const path = this.storedPath(ref.path);
    if (path === undefined) {
      this.errors.push(`${where}: code ref path \`${ref.path}\` is outside the repository. Use a path relative to the repository root.`);
      return undefined;
    }
    return { ...ref, path };
  }

  /** Applies `removeFields`, then `setFields` (upsert by name). */
  private applyFields(where: string, fields: Field[], patch: ElementPatch): Field[] {
    let result = [...fields];
    for (const name of patch.removeFields ?? []) {
      if (!result.some((f) => f.name === name)) {
        const hint = fields.length ? ` Its fields are: ${fields.map((f) => `\`${f.name}\``).join(', ')}.` : ' It has no fields.';
        this.errors.push(`${where}: removeFields: no field \`${name}\`.${hint}`);
      }
      result = result.filter((f) => f.name !== name);
    }
    for (const fieldPatch of patch.setFields ?? []) {
      const at = result.findIndex((f) => f.name === fieldPatch.name);
      const merged: Record<string, unknown> = at >= 0 ? { ...result[at] } : { name: fieldPatch.name, type: '' };
      for (const [key, value] of Object.entries(fieldPatch)) {
        if (value === undefined) continue;
        if (key === 'ref' && value === null) delete merged.ref;
        else merged[key] = value;
      }
      if (at >= 0) result[at] = merged as Field;
      else result.push(merged as Field);
    }
    return result;
  }

  private upsertRelation(patch: RelationPatch, index: number): void {
    const where = entryLabel('relations', index, patch.id, patch.label || (patch.from && patch.to ? `${patch.from} → ${patch.to}` : undefined));
    const existing = patch.id ? this.relations.get(patch.id) : undefined;
    if (!existing && !(patch.from && patch.to)) {
      this.errors.push(
        patch.id
          ? `${where}: there is no relation \`${patch.id}\`. To create it, give \`from\` and \`to\`.${didYouMean(patch.id, this.relations.values())}`
          : `${where}: a new relation needs \`from\` and \`to\`.`,
      );
      return;
    }
    const id = existing?.id ?? patch.id ?? uniqueId(slugify(`${patch.from}-${patch.kind ?? 'uses'}-${patch.to}`), new Set(this.relations.keys()));
    const next: Record<string, unknown> = { ...existing, ...withoutKeys(definedOnly(patch), RELATION_HELPERS), id };
    next.codeRefs = this.applyCodeRefs(where, existing?.codeRefs ?? [], (next.codeRefs as CodeRef[] | undefined) ?? [], patch);
    for (const schemaId of patch.schemaIds ?? []) this.supplied.push({ where: `relation \`${id}\``, id: schemaId, what: 'schema id' });
    const parsed = Relation.safeParse(next);
    if (!parsed.success) {
      this.errors.push(`${where}: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
      return;
    }
    const relation = dropUndefined(parsed.data);
    if (existing && JSON.stringify(existing) === JSON.stringify(relation)) return;
    this.relations.set(id, relation);
    this.touched.relations.add(id);
    if (existing) this.markUpdated('relations', id);
    else this.created.relations.add(id);
  }

  private upsertFlow(patch: FlowPatch, index: number): void {
    const where = entryLabel('flows', index, patch.id, patch.name);
    const existing = patch.id ? this.flows.get(patch.id) : undefined;
    if (!existing && !patch.name) {
      this.errors.push(
        patch.id
          ? `${where}: there is no flow \`${patch.id}\`. To create it, give \`name\`.${didYouMean(patch.id, this.flows.values())}`
          : `${where}: a new flow needs \`name\`.`,
      );
      return;
    }
    const id = existing?.id ?? patch.id ?? uniqueId(slugify(patch.name!), new Set(this.flows.keys()));
    const suppliedSteps = new Set<object>(patch.steps ?? []);
    const previousRefs = existing?.steps.flatMap((s) => s.codeRefs) ?? [];
    const settled = new Set<object>();
    const steps = this.applySteps(where, patch.steps ?? existing?.steps ?? [], patch, suppliedSteps, previousRefs, settled);
    steps.forEach((step, i) => {
      if (!suppliedSteps.has(step)) return;
      for (const schemaId of step.schemaIds ?? []) this.supplied.push({ where: `flow \`${id}\` step ${i + 1}`, id: schemaId, what: 'schema id' });
    });
    const parsed = Flow.safeParse({ ...existing, ...withoutKeys(definedOnly(patch), FLOW_HELPERS), steps, id });
    if (!parsed.success) {
      this.errors.push(`${where}: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
      return;
    }
    const flow = dropUndefined({
      ...parsed.data,
      steps: parsed.data.steps.map((s, i) =>
        dropUndefined({ ...s, codeRefs: settled.has(steps[i]!) ? s.codeRefs : this.applyCodeRefs(`flow \`${id}\` step ${i + 1}`, previousRefs, s.codeRefs, {}) }),
      ),
    });
    if (existing && JSON.stringify(existing) === JSON.stringify(flow)) return;
    this.flows.set(id, flow);
    this.touched.flows.add(id);
    if (existing) this.markUpdated('flows', id);
    else this.created.flows.add(id);
  }

  private upsertDiagram(patch: DiagramPatch, index: number): void {
    const where = entryLabel('diagrams', index, patch.id, patch.name);
    const existing = patch.id ? this.diagrams.get(patch.id) : undefined;
    if (!existing && !patch.name) {
      this.errors.push(
        patch.id
          ? `${where}: there is no diagram \`${patch.id}\`. To create it, give \`name\`.${didYouMean(patch.id, this.diagrams.values())}`
          : `${where}: a new diagram needs \`name\`.`,
      );
      return;
    }
    const id = existing?.id ?? patch.id ?? uniqueId(slugify(patch.name!), new Set(this.diagrams.keys()));
    const { diagram, errors } = applyDiagramPatch(existing, patch, { id, model: this.linkTargets() });
    if (!diagram) {
      this.errors.push(...errors);
      return;
    }
    if (existing && JSON.stringify(existing) === JSON.stringify(diagram)) return;
    this.diagrams.set(id, diagram);
    if (existing) this.markUpdated('diagrams', id);
    else this.created.diagrams.add(id);
  }

  private upsertDocument(patch: DocumentPatch, index: number): void {
    const where = entryLabel('documents', index, patch.id, patch.name);
    const existing = patch.id ? this.documents.get(patch.id) : undefined;
    if (!existing && !patch.name) {
      this.errors.push(
        patch.id
          ? `${where}: there is no document \`${patch.id}\`. To create it, give \`name\`.${didYouMean(patch.id, this.documents.values())}`
          : `${where}: a new document needs \`name\`.`,
      );
      return;
    }
    const id = existing?.id ?? patch.id ?? uniqueId(slugify(patch.name!), new Set(this.documents.keys()));
    const { document, errors } = applyDocumentPatch(existing, patch, { id });
    if (!document) {
      this.errors.push(...errors);
      return;
    }
    if (existing && JSON.stringify(existing) === JSON.stringify(document)) return;
    this.documents.set(id, document);
    if (existing) this.markUpdated('documents', id);
    else this.created.documents.add(id);
  }

  private upsertRequirement(patch: RequirementPatch, index: number): void {
    const existing = patch.id ? this.requirements.get(patch.id) : undefined;
    if (!existing && !patch.title) {
      const where = entryLabel('requirements', index, patch.id);
      this.errors.push(
        patch.id
          ? `${where}: there is no requirement \`${patch.id}\`. To create it, give \`title\`.${didYouMean(patch.id, titled(this.requirements.values()).values())}`
          : `${where}: a new requirement needs \`title\`.`,
      );
      return;
    }
    const id = patch.id ?? uniqueId(slugify(patch.title!), new Set([...this.requirements.keys(), ...this.removed.requirements]));
    const { requirement, errors } = applyRequirementPatch(existing, patch, { id, actor: this.actor, now: this.now.toISOString() });
    if (!requirement) {
      this.errors.push(...errors);
      return;
    }
    if (existing === requirement) return;
    this.requirements.set(id, requirement);
    if (existing) this.markUpdated('requirements', id);
    else this.created.requirements.add(id);
  }

  private removeRequirements(ids: string[], patches: RequirementPatch[]): void {
    for (const id of ids) {
      this.requirements.delete(id);
      this.removed.requirements.add(id);
    }
    if (!this.removed.elements.size && !this.removed.decisions.size) return;
    const now = this.now.toISOString();
    for (const requirement of this.requirements.values()) {
      const next = pruneRequirementLinks(requirement, this.removed, patches, now);
      if (next === requirement) continue;
      if (!next) {
        this.errors.push(`Requirement \`${requirement.id}\` would lose its last target. Reassign or delete it in the same change set, or set \`about: []\` to make it project-wide.`);
        continue;
      }
      this.requirements.set(next.id, next);
      this.markUpdated('requirements', next.id);
      this.warnings.push(`Requirement \`${next.id}\` lost links to removed elements or decisions.`);
    }
  }

  private upsertDecision(patch: DecisionPatch, index: number): void {
    const where = entryLabel('decisions', index, patch.id, patch.title);
    const existing = patch.id ? this.decisions.get(patch.id) : undefined;
    if (!existing && !patch.title) {
      this.errors.push(
        patch.id
          ? `${where}: there is no decision \`${patch.id}\`. To create it, give \`title\`.${didYouMean(patch.id, titled(this.decisions.values()).values())}`
          : `${where}: a new decision needs \`title\`.`,
      );
      return;
    }
    const id = existing?.id ?? patch.id ?? uniqueId(slugify(patch.title!), new Set(this.decisions.keys()));
    const { decision, errors } = applyDecisionPatch(existing, patch, { id, actor: this.actor, now: this.now.toISOString() });
    if (!decision) {
      this.errors.push(...errors);
      return;
    }
    if (existing && JSON.stringify(existing) === JSON.stringify(decision)) return;
    this.decisions.set(id, decision);
    this.touched.decisions.add(id);
    if (existing) this.markUpdated('decisions', id);
    else this.created.decisions.add(id);
  }

  /**
   * Removes decisions, clearing `supersededBy` where it pointed at one (the status stays), and takes removed
   * elements out of every decision's `about`, with a warning; the decision stays, and one that lost every element
   * moves to the nearest remaining parent.
   */
  private removeDecisions(gone: Set<string>, doomed: Set<string>): void {
    for (const id of gone) {
      this.decisions.delete(id);
      this.removed.decisions.add(id);
    }
    if (!gone.size && !doomed.size) return;
    for (const decision of [...this.decisions.values()]) {
      const next = withoutRemoved(decision, { decisions: gone, elements: doomed }, [...this.model.elements, ...this.elements.values()]);
      if (next === decision) continue;
      const lost = decision.about.filter((id) => doomed.has(id));
      const moved = lost.length && lost.length === decision.about.length;
      const now = !moved ? '' : next.about.length ? `; now about ${next.about.map((id) => `\`${id}\``).join(', ')}, the nearest remaining parent` : '; now about the whole project';
      if (lost.length) this.warnings.push(`decision \`${decision.id}\`: no longer about ${lost.map((id) => `\`${id}\``).join(', ')}, removed in this change set${now}.`);
      this.decisions.set(decision.id, next);
      this.markUpdated('decisions', decision.id);
    }
  }

  /** What diagram shapes may link to right now. */
  private linkTargets(): Pick<Model, 'elements' | 'flows' | 'diagrams'> {
    return { elements: [...this.elements.values()], flows: [...this.flows.values()], diagrams: [...this.diagrams.values()] };
  }

  /** Shapes that linked to something this change set removed stay, as plain shapes with the name they showed. */
  private unlinkLostShapes(): void {
    if (!this.removed.elements.size && !this.removed.flows.size && !this.removed.diagrams.size) return;
    const targets = this.linkTargets();
    for (const current of [...this.diagrams.values()]) {
      const { diagram, lost } = unlinkLost(current, targets, this.base);
      if (!lost.length) continue;
      for (const { shape, link } of lost) {
        this.warnings.push(`diagram \`${diagram.id}\` shape \`${shape}\`: unlinked from removed ${link.type} \`${link.id}\`, it keeps the name it showed.`);
      }
      this.diagrams.set(diagram.id, diagram);
      this.markUpdated('diagrams', diagram.id);
    }
  }

  /**
   * Applies `updateSteps`, `removeSteps` and `insertSteps`. All indices are 0-based and
   * refer to `steps` as given; steps whose schema ids come from the patch go into `supplied`.
   */
  private applySteps(where: string, steps: FlowStep[], patch: FlowPatch, supplied: Set<object>, previousRefs: CodeRef[], settled: Set<object>): FlowStep[] {
    const count = steps.length;
    const inRange = (op: string, index: number, max: number) => {
      if (index <= max) return true;
      const extent = count ? `the flow has ${count} step${count === 1 ? '' : 's'}, indices 0 to ${count - 1}` : 'the flow has no steps';
      this.errors.push(`${where}: ${op}: index ${index} is out of range (${extent}).`);
      return false;
    };
    const slots: (FlowStep | undefined)[] = [...steps];
    const removed = new Set(patch.removeSteps ?? []);
    for (const update of patch.updateSteps ?? []) {
      if (!inRange('updateSteps', update.index, count - 1)) continue;
      if (removed.has(update.index)) {
        this.errors.push(`${where}: index ${update.index} is both updated and removed.`);
        continue;
      }
      const { index } = update;
      const changes = withoutKeys(definedOnly(update), STEP_HELPERS);
      const before = slots[index]!;
      const merged = { ...before, ...changes } as FlowStep;
      // Provenance follows the step through merges: later updates to the same index keep what earlier ones supplied.
      if (changes.schemaIds || supplied.has(before)) supplied.add(merged);
      if (changes.codeRefs || update.addCodeRefs || update.removeCodeRefs) {
        merged.codeRefs = this.applyCodeRefs(`${where} step ${index + 1}`, previousRefs, merged.codeRefs ?? [], update);
        settled.add(merged);
      } else if (settled.has(before)) settled.add(merged);
      slots[index] = merged;
    }
    for (const index of removed) if (inRange('removeSteps', index, count - 1)) slots[index] = undefined;
    const inserts = new Map<number, FlowStep[]>();
    for (const insert of patch.insertSteps ?? []) {
      if (!inRange('insertSteps', insert.index, count)) continue;
      inserts.set(insert.index, [...(inserts.get(insert.index) ?? []), insert.step]);
      supplied.add(insert.step);
    }
    const out: FlowStep[] = [];
    for (let i = 0; i <= count; i++) {
      out.push(...(inserts.get(i) ?? []));
      if (slots[i]) out.push(slots[i]!);
    }
    return out;
  }

  private checkElements(): void {
    for (const id of this.touched.elements) {
      const element = this.elements.get(id)!;
      if (element.parentId === undefined) continue;
      if (element.parentId === id) this.errors.push(`element \`${id}\`: cannot be its own parent.`);
      else if (!this.elements.has(element.parentId)) {
        this.errors.push(`element \`${id}\`: unknown parent \`${element.parentId}\`.${didYouMean(element.parentId, this.elements.values())}`);
      } else {
        const seen = new Set<string>([id]);
        let cursor = this.elements.get(element.parentId);
        while (cursor) {
          if (seen.has(cursor.id)) {
            this.errors.push(`element \`${id}\`: putting it inside \`${element.parentId}\` creates a containment cycle (\`${element.parentId}\` is inside \`${id}\`).`);
            break;
          }
          seen.add(cursor.id);
          cursor = cursor.parentId ? this.elements.get(cursor.parentId) : undefined;
        }
      }
    }
  }

  private checkRelations(): void {
    for (const id of this.touched.relations) {
      const relation = this.relations.get(id)!;
      for (const end of ['from', 'to'] as const) {
        if (!this.elements.has(relation[end])) {
          this.errors.push(`relation \`${id}\`: unknown element \`${relation[end]}\` in \`${end}\`.${didYouMean(relation[end], this.elements.values())}`);
        }
      }
    }
  }

  private checkFlows(): void {
    for (const id of this.touched.flows) {
      this.flows.get(id)!.steps.forEach((step, i) => {
        for (const end of ['from', 'to'] as const) {
          if (!this.elements.has(step[end])) {
            this.errors.push(`flow \`${id}\` step ${i + 1}: unknown element \`${step[end]}\` in \`${end}\`.${didYouMean(step[end], this.elements.values())}`);
          }
        }
      });
    }
  }

  /** Decisions written in this change set: `about` names existing elements, `supersededBy` another decision, without a cycle. */
  private checkDecisions(): void {
    for (const id of this.touched.decisions) {
      const decision = this.decisions.get(id)!;
      for (const elementId of decision.about) {
        if (this.elements.has(elementId)) continue;
        const reason = this.removed.elements.has(elementId) ? ' It is removed in this change set.' : didYouMean(elementId, this.elements.values());
        this.errors.push(`decision \`${id}\`: unknown element \`${elementId}\` in \`about\`.${reason}`);
      }
      const next = decision.supersededBy;
      if (!next) continue;
      if (!this.decisions.has(next)) {
        const reason = this.removed.decisions.has(next) ? ' It is removed in this change set.' : didYouMean(next, titled(this.decisions.values()).values());
        this.errors.push(`decision \`${id}\`: unknown decision \`${next}\` in \`supersededBy\`.${reason}`);
        continue;
      }
      const chain = [id];
      for (let cursor = this.decisions.get(next); cursor; cursor = cursor.supersededBy ? this.decisions.get(cursor.supersededBy) : undefined) {
        if (chain.includes(cursor.id)) {
          this.errors.push(`decision \`${id}\`: superseding it by \`${next}\` closes a cycle (${[...chain, cursor.id].map((c) => `\`${c}\``).join(' → ')}).`);
          break;
        }
        chain.push(cursor.id);
      }
    }
  }

  /** Schema ids and field refs written in this change set must name schemas after it is applied. */
  private checkSuppliedSchemas(): void {
    for (const ref of this.supplied) {
      if (!this.isSchema(ref.id)) this.errors.push(`${ref.where}: ${ref.what} \`${ref.id}\`: ${this.notSchemaReason(ref.id)}`);
    }
  }

  /** Cleans `schemaIds` and field refs that point at elements removed or no longer of kind `schema`. */
  private dropLostSchemas(): void {
    const lost = new Set([...this.baseKinds].filter(([id, kind]) => kind === 'schema' && !this.isSchema(id)).map(([id]) => id));
    if (!lost.size) return;
    for (const element of [...this.elements.values()]) {
      if (!element.fields.some((f) => f.ref && lost.has(f.ref))) continue;
      const fields = element.fields.map((f) => {
        if (!f.ref || !lost.has(f.ref)) return f;
        this.warnings.push(`element \`${element.id}\` field \`${f.name}\`: dropped ref \`${f.ref}\`, ${this.notSchemaReason(f.ref)}`);
        return dropUndefined({ ...f, ref: undefined });
      });
      this.elements.set(element.id, { ...element, fields });
      this.markUpdated('elements', element.id);
    }
    const keep = (ids: string[], where: string) =>
      ids.filter((schemaId) => {
        if (!lost.has(schemaId)) return true;
        this.warnings.push(`${where}: dropped schema id \`${schemaId}\`, ${this.notSchemaReason(schemaId)}`);
        return false;
      });
    for (const relation of [...this.relations.values()]) {
      if (!relation.schemaIds.some((d) => lost.has(d))) continue;
      this.relations.set(relation.id, { ...relation, schemaIds: keep(relation.schemaIds, `relation \`${relation.id}\``) });
      this.markUpdated('relations', relation.id);
    }
    for (const flow of [...this.flows.values()]) {
      if (!flow.steps.some((s) => s.schemaIds.some((d) => lost.has(d)))) continue;
      const steps = flow.steps.map((s, i) => (s.schemaIds.some((d) => lost.has(d)) ? { ...s, schemaIds: keep(s.schemaIds, `flow \`${flow.id}\` step ${i + 1}`) } : s));
      this.flows.set(flow.id, { ...flow, steps });
      this.markUpdated('flows', flow.id);
    }
  }

  private isSchema(id: string): boolean {
    return this.elements.get(id)?.kind === 'schema';
  }

  private notSchemaReason(id: string): string {
    if (this.removed.elements.has(id)) return 'it is removed in this change set.';
    const element = this.elements.get(id);
    if (element) return `it is a ${element.kind}, not a schema.`;
    const schemas = [...this.elements.values()].filter((e) => e.kind === 'schema');
    return `no such schema.${didYouMean(id, schemas)}`;
  }

  private applyLayout(patch: NonNullable<ChangeSet['layout']>): void {
    for (const [canvas, positions] of Object.entries(patch)) {
      const target = { ...this.layout[canvas] };
      for (const [id, position] of Object.entries(positions)) {
        const current = target[id];
        if (position === null) {
          if (current) {
            delete target[id];
            this.layoutChanged = true;
          }
        } else if (!current || current.x !== position.x || current.y !== position.y) {
          target[id] = { x: position.x, y: position.y };
          this.layoutChanged = true;
        }
      }
      if (Object.keys(target).length) this.layout[canvas] = target;
      else delete this.layout[canvas];
    }
  }

  private markUpdated(collection: Collection, id: string): void {
    if (!this.created[collection].has(id)) this.updated[collection].add(id);
  }
}

/** Compares two models and lists what differs, for journaling undo and reloads. */
export function diffModels(before: Model, after: Model): { created: IdLists; updated: IdLists; removed: IdLists } {
  const result = { created: emptyLists(), updated: emptyLists(), removed: emptyLists() };
  for (const collection of COLLECTIONS) {
    const old = new Map<string, unknown>(before[collection].map((e) => [e.id, e]));
    const now = new Map<string, unknown>(after[collection].map((e) => [e.id, e]));
    for (const [id, item] of now) {
      if (!old.has(id)) result.created[collection].push(id);
      else if (JSON.stringify(old.get(id)) !== JSON.stringify(item)) result.updated[collection].push(id);
    }
    for (const id of old.keys()) if (!now.has(id)) result.removed[collection].push(id);
  }
  return result;
}

export function emptyLists(): IdLists {
  return { elements: [], relations: [], flows: [], diagrams: [], documents: [], decisions: [], requirements: [] };
}

export function describeChanges(created: IdLists, updated: IdLists, removed: IdLists): string {
  const parts: string[] = [];
  const phrase = (verb: string, lists: IdLists) => {
    const items = COLLECTIONS
      .filter((c) => lists[c].length)
      .map((c) => `${lists[c].length} ${lists[c].length === 1 ? c.slice(0, -1) : c}`);
    if (items.length) parts.push(`${verb} ${items.join(', ')}`);
  };
  phrase('added', created);
  phrase('updated', updated);
  phrase('removed', removed);
  if (!parts.length) return 'Updated the model';
  const text = parts.join('; ');
  return text[0]!.toUpperCase() + text.slice(1);
}

/** The one item a change only updated (nothing created or removed), if that is all it did. */
export function onlyUpdated(lists: { created: IdLists; updated: IdLists; removed: IdLists }): { collection: Collection; id: string } | undefined {
  const all = (l: IdLists) => COLLECTIONS.flatMap((c) => l[c]);
  if (all(lists.created).length || all(lists.removed).length || all(lists.updated).length !== 1) return undefined;
  const collection = COLLECTIONS.find((c) => lists.updated[c].length)!;
  return { collection, id: lists.updated[collection][0]! };
}

const PROPERTY_WORDS: Record<string, string> = {
  codeRefs: 'code links',
  parentId: 'parent',
  schemaIds: 'schemas',
  from: 'ends',
  to: 'ends',
  blocks: 'text',
  decidedAt: 'status',
  supersededBy: 'superseded by',
};

/** A generated summary for an update of one item, naming what changed between `before` and `after`: "Edited Order: fields, summary". */
export function describeEdit(collection: Collection, before: object | undefined, after: object, model: Model): string {
  const name = (id: string) => model.elements.find((e) => e.id === id)?.name ?? id;
  const item = after as { id: string; name?: string; title?: string; from?: string; to?: string };
  const label = collection === 'relations' ? `${name(item.from!)} → ${name(item.to!)}` : (item.name ?? item.title ?? item.id);
  const old = (before ?? {}) as Record<string, unknown>;
  const now = after as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(old), ...Object.keys(now)])].filter((k) => k !== 'updatedAt' && JSON.stringify(old[k]) !== JSON.stringify(now[k]));
  const words = [...new Set(keys.map((k) => PROPERTY_WORDS[k] ?? k))];
  return words.length ? `Edited ${label}: ${words.join(', ')}` : `Edited ${label}`;
}

function sets(): Record<Collection, Set<string>> {
  return { elements: new Set(), relations: new Set(), flows: new Set(), diagrams: new Set(), documents: new Set(), decisions: new Set(), requirements: new Set() };
}

/** Adapt titles to the names expected by did-you-mean hints. */
function titled(items: Iterable<Decision | Requirement>): Map<string, { id: string; name: string }> {
  return new Map([...items].map((item) => [item.id, { id: item.id, name: item.title }]));
}

function entryLabel(collection: Collection, index: number, id?: string, name?: string): string {
  if (id) return `${collection.slice(0, -1)} \`${id}\``;
  return `${collection}[${index}]${name ? ` ("${name}")` : ''}`;
}

function definedOnly<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>;
}

function dropUndefined<T extends object>(value: T): T {
  return definedOnly(value) as T;
}

function withoutKeys<T extends object>(value: T, keys: ReadonlySet<string>): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([key]) => !keys.has(key))) as Partial<T>;
}

function sameRef(a: CodeRef, b: CodeRef): boolean {
  return a.path === b.path && a.symbol === b.symbol && a.startLine === b.startLine && a.endLine === b.endLine;
}

/** What a ref points at and its seal, for recognizing a resent ref as the stored one. */
function sealKey(ref: CodeRef): string {
  return JSON.stringify([ref.path, ref.symbol ?? null, ref.startLine ?? null, ref.endLine ?? null, ref.digest ?? null]);
}

function describeRef(ref: CodeRef): string {
  const lines = ref.startLine ? ` lines ${lineSpan(ref)}` : '';
  return `\`${ref.path}\`${ref.symbol ? ` (\`${ref.symbol}\`)` : ''}${lines}`;
}

function lineSpan(ref: CodeRef): string {
  return ref.endLine && ref.endLine !== ref.startLine ? `${ref.startLine}–${ref.endLine}` : `${ref.startLine}`;
}

function staleWarning(ref: CodeRef, reason: string): string {
  switch (reason) {
    case 'missing-file':
      return 'the file does not exist (yet).';
    case 'line-out-of-range':
      return 'the line range is past the end of the file.';
    case 'symbol-not-found':
      return `\`${ref.symbol}\` does not occur in the file as an identifier.`;
    case 'symbol-outside-range':
      return `\`${ref.symbol}\` does not occur within lines ${lineSpan(ref)}. A symbol must literally occur in its range; for things registered by a string name (routes, tool names), give the line range without a symbol.`;
    default:
      return reason;
  }
}

function describePath(input: unknown, path: readonly PropertyKey[]): string {
  let out = '';
  let cursor: unknown = input;
  path.forEach((key, i) => {
    if (typeof key === 'number') {
      out += `[${key}]`;
      cursor = Array.isArray(cursor) ? cursor[key] : undefined;
      const entry = cursor as { id?: unknown; name?: unknown } | undefined;
      const tag = typeof entry?.id === 'string' ? entry.id : typeof entry?.name === 'string' ? entry.name : undefined;
      if (tag && i < path.length - 1) out += ` ("${tag}")`;
    } else {
      out += `${out ? '.' : ''}${String(key)}`;
      cursor = cursor && typeof cursor === 'object' ? (cursor as Record<string, unknown>)[key as string] : undefined;
    }
  });
  return out || '(root)';
}
