import { type CodeRef, type Decision, type Diagram, type Element, type ElementKind, type Flow, type Model, type ModelLink, normalizeCodePath, type Relation, type Requirement } from '../shared/model.ts';
import { decisionsOn, decisionsWithin } from '../shared/decisions.ts';
import { requirementsFor, requirementsWithin } from '../shared/requirements.ts';
import { mentions } from '../shared/docs/pages.ts';
import type { RefType } from '../shared/docs/refs.ts';
import { ancestorsOf, indexById } from '../shared/projection.ts';

/** How many underlying relation ids a merged thread lists. */
export const THREAD_ID_CAP = 10;

/** The compact form every tool uses when listing elements. */
export interface CompactElement {
  id: string;
  kind: ElementKind;
  name: string;
  summary?: string;
  status: Element['status'];
  parentId?: string;
}

export function compact(element: Element): CompactElement {
  return {
    id: element.id,
    kind: element.kind,
    name: element.name,
    ...(element.summary ? { summary: element.summary } : {}),
    status: element.status,
    ...(element.parentId ? { parentId: element.parentId } : {}),
  };
}

/** A diagram in a list: what it is called and how big it is. */
export function diagramEntry(diagram: Diagram): Record<string, unknown> {
  return pruned({ id: diagram.id, name: diagram.name, summary: diagram.summary, shapes: diagram.shapes.length });
}

/** A decision in a list: what it asks or settles and where it stands. */
export function decisionEntry(decision: Decision): Record<string, unknown> {
  return { id: decision.id, title: decision.title, status: decision.status };
}

export function requirementEntry(r: Requirement) {
  return { id: r.id, title: r.title, status: r.status };
}

export function compactRelation(relation: Relation): Record<string, unknown> {
  return pruned({
    id: relation.id,
    from: relation.from,
    to: relation.to,
    kind: relation.kind,
    label: relation.label,
    technology: relation.technology,
    schemaIds: relation.schemaIds,
    status: relation.status === 'built' ? undefined : relation.status,
  });
}

/** Read-only queries over one model snapshot. */
export class ModelView {
  readonly byId: Map<string, Element>;
  readonly relationsById: Map<string, Relation>;
  readonly flowsById: Map<string, Flow>;
  readonly requirementsById: Map<string, Requirement>;
  readonly decisionsById: Map<string, Decision>;

  constructor(readonly model: Model) {
    this.byId = indexById(model.elements);
    this.relationsById = indexById(model.relations);
    this.flowsById = indexById(model.flows);
    this.requirementsById = indexById(model.requirements);
    this.decisionsById = indexById(model.decisions);
  }

  children(id: string | undefined): Element[] {
    return this.model.elements.filter((e) => (id ? e.parentId === id : !e.parentId || !this.byId.has(e.parentId)));
  }

  ref(id: string): { id: string; name: string; kind: ElementKind } | { id: string; missing: true } {
    const e = this.byId.get(id);
    return e ? { id, name: e.name, kind: e.kind } : { id, missing: true };
  }

  /** One element with everything around it: parents, children, relations, flows and schemas it touches. */
  expandElement(id: string): Record<string, unknown> | undefined {
    const element = this.byId.get(id);
    if (!element) return undefined;
    const out = this.relationsOf(id, 'from');
    const incoming = this.relationsOf(id, 'to');
    const flows = this.model.flows
      .map((f) => ({ flow: f, steps: f.steps.flatMap((s, i) => (s.from === id || s.to === id || s.schemaIds.includes(id) ? [i + 1] : [])) }))
      .filter((x) => x.steps.length)
      .map((x) => ({ id: x.flow.id, name: x.flow.name, steps: x.steps }));
    const requirements = requirementsFor(this.model, id);
    const applicable = new Set(requirements.map((r) => r.id));
    const requirementsInside = requirementsWithin(this.model, id).filter((r) => !applicable.has(r.id)).length;
    const decisions = decisionsOn(this.model, id);
    const listed = new Set(decisions.map((d) => d.decision.id));
    const inside = decisionsWithin(this.model, id).filter((d) => !listed.has(d.id)).length;
    return pruned({
      ...pruned({ ...element }),
      parentChain: ancestorsOf(id, this.byId).map((a) => ({ id: a.id, name: a.name, kind: a.kind })),
      children: this.children(id).map(compact),
      relationsOut: out,
      relationsIn: incoming,
      flows,
      schemas: element.kind === 'schema' ? undefined : this.schemasTouchedBy(id),
      usedBy: element.kind === 'schema' ? this.usersOfSchema(id) : undefined,
      referencedByFields: element.kind === 'schema' ? this.fieldRefsTo(id) : undefined,
      diagrams: this.diagramsShowing({ type: 'element', id }),
      documents: this.documentsMentioning('element', id),
      requirements: requirements.map((r) => ({ ...requirementEntry(r), ...(r.about.length ? { about: r.about } : { projectWide: true }) })),
      requirementsInside: requirementsInside || undefined,
      decisions: decisions.map(({ decision, on, projectWide }) => ({ ...decisionEntry(decision), ...(on ? { on } : {}), ...(projectWide ? { projectWide } : {}) })),
      decisionsInside: inside || undefined,
    });
  }

  expandRequirement(id: string): Record<string, unknown> | undefined {
    const r = this.requirementsById.get(id);
    if (!r) return undefined;
    return {
      type: 'requirement',
      ...r,
      about: r.about.map((target) => this.ref(target)),
      decisions: r.decisions.map((key) => decisionEntry(this.decisionsById.get(key)!)),
      documents: this.documentsMentioning('requirement', id),
    };
  }

  /** One decision in full: the elements it is about, what it superseded and what superseded it, the documents that mention it. */
  expandDecision(id: string): Record<string, unknown> | undefined {
    const decision = this.decisionsById.get(id);
    if (!decision) return undefined;
    const titled = (d: Decision) => ({ id: d.id, title: d.title });
    const successor = decision.supersededBy ? this.decisionsById.get(decision.supersededBy) : undefined;
    return pruned({
      type: 'decision',
      ...pruned({ ...decision }),
      about: decision.about.map((a) => this.ref(a)),
      supersededBy: successor ? titled(successor) : decision.supersededBy,
      supersedes: this.model.decisions.filter((d) => d.supersededBy === id).map(titled),
      requirements: this.model.requirements.filter((r) => r.decisions.includes(id)).map(requirementEntry),
      documents: this.documentsMentioning('decision', id),
    });
  }

  /** The documents that mention an item (inline links, embeds, block sources), with the blocks that do. */
  documentsMentioning(type: RefType, id: string): { id: string; name: string; blockIds: string[] }[] {
    return (mentions(this.model.documents).get(`${type}:${id}`) ?? []).map((m) => ({ id: m.docId, name: m.name, blockIds: m.blockIds }));
  }

  /** The diagrams with a shape linked to this element, flow or diagram. */
  diagramsShowing(link: ModelLink): { id: string; name: string }[] {
    return this.model.diagrams.filter((d) => d.shapes.some((s) => s.link?.type === link.type && s.link.id === link.id)).map((d) => ({ id: d.id, name: d.name }));
  }

  expandRelation(id: string): Record<string, unknown> | undefined {
    const relation = this.relationsById.get(id);
    if (!relation) return undefined;
    return pruned({
      ...pruned({ ...relation }),
      type: 'relation',
      fromElement: this.ref(relation.from),
      toElement: this.ref(relation.to),
      schemas: relation.schemaIds.map((d) => this.ref(d)),
      documents: this.documentsMentioning('relation', id),
    });
  }

  private relationsOf(id: string, end: 'from' | 'to'): Record<string, unknown>[] {
    const other = end === 'from' ? 'to' : 'from';
    return this.model.relations
      .filter((r) => r[end] === id)
      .map((r) => pruned({ id: r.id, kind: r.kind, label: r.label, [other]: this.ref(r[other]), technology: r.technology, schemaIds: r.schemaIds, status: r.status === 'built' ? undefined : r.status }));
  }

  /** Schemas an element touches directly (reads, writes, produces, consumes…) or that travel over its relations. */
  schemasTouchedBy(id: string): { id: string; name: string; via: string }[] {
    const out = new Map<string, { id: string; name: string; via: Set<string> }>();
    const add = (schemaId: string, via: string) => {
      const d = this.byId.get(schemaId);
      if (!d || d.kind !== 'schema') return;
      const entry = out.get(schemaId) ?? { id: schemaId, name: d.name, via: new Set<string>() };
      entry.via.add(via);
      out.set(schemaId, entry);
    };
    for (const r of this.model.relations) {
      if (r.from === id) add(r.to, r.kind);
      if (r.to === id) add(r.from, `${r.kind} (incoming)`);
      if (r.from === id || r.to === id) for (const d of r.schemaIds) add(d, `carried by ${r.id}`);
    }
    for (const e of this.model.elements) if (e.kind === 'schema' && e.parentId === id) add(e.id, 'defines');
    return [...out.values()].map((e) => ({ id: e.id, name: e.name, via: [...e.via].join(', ') }));
  }

  /** Elements other than schemas that touch a schema, once each, with every way they use it. */
  usersOfSchema(schemaId: string): { id: string; name: string; kind: string; via: string[] }[] {
    const out = new Map<string, { id: string; name: string; kind: string; via: string[] }>();
    const add = (id: string, via: string) => {
      const e = this.byId.get(id);
      if (!e) return;
      const entry = out.get(id) ?? { id: e.id, name: e.name, kind: e.kind, via: [] };
      if (!entry.via.includes(via)) entry.via.push(via);
      out.set(id, entry);
    };
    for (const r of this.model.relations) {
      const otherId = r.to === schemaId ? r.from : r.from === schemaId ? r.to : undefined;
      if (otherId && this.byId.get(otherId)?.kind !== 'schema') add(otherId, r.to === schemaId ? r.kind : `${r.kind} (incoming)`);
      if (r.schemaIds.includes(schemaId)) for (const end of [r.from, r.to]) add(end, `carried by ${r.id}`);
    }
    return [...out.values()];
  }

  /** The Schemas view with nothing selected: every schema as a card, grouped by owner. */
  schemaCatalog(): Record<string, unknown> {
    const schemas = this.model.elements.filter((e) => e.kind === 'schema');
    const groups = new Map<string, number>();
    for (const d of schemas) {
      const owner = d.parentId && this.byId.has(d.parentId) ? d.parentId : '';
      groups.set(owner, (groups.get(owner) ?? 0) + 1);
    }
    return {
      state: 'catalog',
      shows: 'Every schema as a compact card (name, format, field count), grouped by owner. Nothing is in focus.',
      schemas: schemas.length,
      groups: [...groups].map(([owner, count]) => (owner ? { owner: { id: owner, name: this.byId.get(owner)!.name }, count } : { owner: null, count })),
    };
  }

  /**
   * The Schemas view focused on one schema, as drawn: the schema with all its fields, the schemas it
   * references (field refs, `references` relations) and those referencing it, and the elements that use it, by verb.
   */
  schemaFocus(id: string): Record<string, unknown> {
    const center = this.byId.get(id)!;
    const isSchema = (other: string) => other !== id && this.byId.get(other)?.kind === 'schema';
    const neighbors = () => new Map<string, string[]>();
    const references = neighbors();
    const referencedBy = neighbors();
    const add = (map: Map<string, string[]>, other: string, via: string) => map.set(other, [...(map.get(other) ?? []), via]);
    for (const f of center.fields) if (f.ref && isSchema(f.ref)) add(references, f.ref, `field ${f.name}`);
    for (const e of this.model.elements) if (isSchema(e.id)) for (const f of e.fields) if (f.ref === id) add(referencedBy, e.id, `field ${f.name}`);
    const users = new Map<string, Record<string, unknown>[]>();
    const use = (verb: string, entry: Record<string, unknown>) => users.set(verb, [...(users.get(verb) ?? []), entry]);
    for (const r of this.model.relations) {
      if (r.from === id && isSchema(r.to)) add(references, r.to, `relation ${r.id}`);
      else if (r.to === id && isSchema(r.from)) add(referencedBy, r.from, `relation ${r.id}`);
      else {
        const other = r.from === id ? r.to : r.to === id ? r.from : undefined;
        const element = other ? this.byId.get(other) : undefined;
        if (element && element.kind !== 'schema') use(r.kind, { id: element.id, name: element.name, kind: element.kind, relationId: r.id });
      }
      if (r.schemaIds.includes(id) && this.byId.get(r.from)?.kind !== 'schema' && this.byId.get(r.to)?.kind !== 'schema') {
        use('carried', { from: this.ref(r.from), to: this.ref(r.to), relationId: r.id });
      }
    }
    const listed = (map: Map<string, string[]>) => [...map].map(([other, via]) => ({ id: other, name: this.byId.get(other)!.name, via }));
    return pruned({
      state: 'focus',
      structure: pruned({ ...compact(center), format: center.format, fields: center.fields }),
      references: listed(references),
      referencedBy: listed(referencedBy),
      users: [...users].map(([verb, elements]) => ({ verb, elements })),
    });
  }

  fieldRefsTo(schemaId: string): { id: string; name: string; field: string }[] {
    return this.model.elements.flatMap((e) => e.fields.filter((f) => f.ref === schemaId).map((f) => ({ id: e.id, name: e.name, field: f.name })));
  }

  /**
   * Nested outline below a scope, `depth` levels deep. Elements filtered out by kind pass their children up.
   * Relations are lifted to the listed elements (and, for a scope, to the outside neighbors they connect to),
   * the way the diagram draws them.
   */
  outline(options: { scopeId?: string; depth: number; kinds?: ElementKind[]; includeSchemas: boolean }): Record<string, unknown> {
    const included = new Set<string>();
    const shown = (e: Element) => options.includeSchemas || e.kind !== 'schema';
    const keep = (e: Element) => shown(e) && (!options.kinds?.length || options.kinds.includes(e.kind));
    const build = (parentId: string | undefined, level: number): Record<string, unknown>[] => {
      const nodes: Record<string, unknown>[] = [];
      for (const child of this.children(parentId)) {
        if (child.id === parentId || !shown(child)) continue;
        if (!keep(child)) {
          if (level <= options.depth) nodes.push(...build(child.id, level));
          continue;
        }
        included.add(child.id);
        const node: Record<string, unknown> = { ...compact(child) };
        delete node.parentId;
        if (child.technology) node.technology = child.technology;
        const kids = this.children(child.id);
        const childCount = kids.filter((k) => k.kind !== 'schema').length;
        const schemaCount = kids.length - childCount;
        if (childCount) node.childCount = childCount;
        if (schemaCount) node.schemaCount = schemaCount;
        if (level < options.depth) {
          const nested = build(child.id, level + 1);
          if (nested.length) node.children = nested;
        }
        nodes.push(node);
      }
      return nodes;
    };
    const tree = build(options.scopeId, 1);
    const scope = options.scopeId ? this.byId.get(options.scopeId) : undefined;
    const { threads, neighbors } = this.liftRelations(included, scope, options.includeSchemas);
    const byKind: Record<string, number> = {};
    for (const e of this.model.elements) byKind[e.kind] = (byKind[e.kind] ?? 0) + 1;
    return pruned({
      model: { name: this.model.name, description: this.model.description || undefined },
      scope: scope ? { ...compact(scope), breadcrumb: [...ancestorsOf(scope.id, this.byId), scope].map((e) => ({ id: e.id, name: e.name })) } : undefined,
      elements: tree,
      neighbors: neighbors.map((id) => this.ref(id)),
      relations: threads,
      flows: this.model.flows.map((f) => ({ id: f.id, name: f.name, steps: f.steps.length })),
      diagrams: this.model.diagrams.map(diagramEntry),
      documents: this.model.documents.map((d) => pruned({ id: d.id, name: d.name, summary: d.summary, parent: d.parent, blocks: d.blocks.length })),
      counts: {
        elements: this.model.elements.length,
        byKind,
        relations: this.model.relations.length,
        flows: this.model.flows.length,
        diagrams: this.model.diagrams.length,
        documents: this.model.documents.length,
        decisions: this.statusCounts(this.model.decisions),
        requirements: this.statusCounts(this.model.requirements),
      },
    });
  }

  /** How many of these records have each status; statuses without any are left out. */
  statusCounts(records: readonly (Decision | Requirement)[]): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const d of records) counts[d.status] = (counts[d.status] ?? 0) + 1;
    return counts;
  }

  /**
   * Maps every relation onto the listed elements: each end goes to its nearest listed ancestor-or-self,
   * or, outside a scope, to the highest ancestor that is not the scope or above it. A single relation
   * between two listed elements stays as itself; everything else becomes a merged thread.
   */
  private liftRelations(included: Set<string>, scope: Element | undefined, includeSchemas: boolean): { threads: Record<string, unknown>[]; neighbors: string[] } {
    const hidden = new Set(scope ? [...ancestorsOf(scope.id, this.byId), scope].map((e) => e.id) : []);
    const visibleFor = (id: string): { id: string; neighbor: boolean } | undefined => {
      const element = this.byId.get(id);
      if (!element) return undefined;
      if (element.kind === 'schema') return includeSchemas && included.has(id) ? { id, neighbor: false } : undefined;
      const chain = [...ancestorsOf(id, this.byId), element];
      if (!scope || chain.some((e) => e.id === scope.id)) {
        const nearest = chain.findLast((e) => included.has(e.id));
        return nearest ? { id: nearest.id, neighbor: false } : undefined;
      }
      const outside = chain.find((e) => !hidden.has(e.id));
      return outside ? { id: outside.id, neighbor: true } : undefined;
    };
    const threads = new Map<string, { from: string; to: string; relations: Relation[] }>();
    const neighbors = new Set<string>();
    for (const relation of this.model.relations) {
      const from = visibleFor(relation.from);
      const to = visibleFor(relation.to);
      if (!from || !to || from.id === to.id || (from.neighbor && to.neighbor)) continue;
      if (from.neighbor) neighbors.add(from.id);
      if (to.neighbor) neighbors.add(to.id);
      const key = `${from.id}->${to.id}`;
      const thread = threads.get(key) ?? { from: from.id, to: to.id, relations: [] };
      thread.relations.push(relation);
      threads.set(key, thread);
    }
    return {
      neighbors: [...neighbors],
      threads: [...threads.values()].map((t) => {
        const only = t.relations.length === 1 ? t.relations[0]! : undefined;
        if (only && only.from === t.from && only.to === t.to) return compactRelation(only);
        return {
          from: t.from,
          to: t.to,
          count: t.relations.length,
          relationIds: t.relations.slice(0, THREAD_ID_CAP).map((r) => r.id),
          kinds: [...new Set(t.relations.map((r) => r.kind))],
        };
      }),
    };
  }

  /**
   * Elements whose name, id, tags, summary, field names, code paths, technology or description contain every
   * term, best first, and, unless `kinds` narrows the search to elements, diagrams whose name, id, summary or
   * shape texts do (marked `type: 'diagram'`), documents and decisions (title, id, outcome, context).
   */
  search(query: string, options: { kinds?: ElementKind[]; limit: number }): Record<string, unknown>[] {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return [];
    const hits: { entry: Record<string, unknown>; name: string; score: number }[] = [];
    const consider = (name: string, haystacks: [string, string, number][], entry: () => Record<string, unknown>) => {
      let score = 0;
      const matched = new Set<string>();
      for (const term of terms) {
        let best = 0;
        for (const [field, text, weight] of haystacks) {
          if (text.toLowerCase().includes(term)) {
            matched.add(field);
            best = Math.max(best, weight);
          }
        }
        if (!best) return;
        score += best;
      }
      hits.push({ entry: { ...entry(), matchedIn: [...matched] }, name, score: score + (name.toLowerCase() === query.toLowerCase() ? 20 : 0) });
    };
    for (const element of this.model.elements) {
      if (options.kinds?.length && !options.kinds.includes(element.kind)) continue;
      consider(
        element.name,
        [
          ['name', element.name, 10],
          ['id', element.id, 6],
          ['tags', element.tags.join(' '), 4],
          ['summary', element.summary, 3],
          ['fields', element.fields.map((f) => `${f.name} ${f.type}`).join(' '), 3],
          ['code', element.codeRefs.map((r) => `${r.path} ${r.symbol ?? ''}`).join(' '), 2],
          ['technology', element.technology ?? '', 2],
          ['description', element.description, 1],
        ],
        () => ({ ...compact(element) }),
      );
    }
    if (!options.kinds?.length) {
      for (const diagram of this.model.diagrams) {
        const texts = diagram.shapes.flatMap((s) => [s.text, s.detail ?? '']).join(' ');
        consider(
          diagram.name,
          [
            ['name', diagram.name, 10],
            ['id', diagram.id, 6],
            ['summary', diagram.summary, 3],
            ['shapes', `${texts} ${diagram.connectors.map((c) => c.label).join(' ')}`, 2],
          ],
          () => ({ type: 'diagram', ...diagramEntry(diagram) }),
        );
      }
      for (const doc of this.model.documents) {
        consider(
          doc.name,
          [
            ['name', doc.name, 10],
            ['id', doc.id, 6],
            ['summary', doc.summary, 3],
            ['text', doc.blocks.map((b) => b.md ?? b.embed?.caption ?? '').join('\n'), 2],
          ],
          () => ({ type: 'document', ...pruned({ id: doc.id, name: doc.name, summary: doc.summary, blocks: doc.blocks.length }) }),
        );
      }
      for (const r of this.model.requirements) {
        consider(
          r.title,
          [
            ['title', r.title, 10],
            ['id', r.id, 6],
            ['description', r.description ?? '', 2],
          ],
          () => ({ type: 'requirement', ...requirementEntry(r) }),
        );
      }
      for (const decision of this.model.decisions) {
        consider(
          decision.title,
          [
            ['title', decision.title, 10],
            ['id', decision.id, 6],
            ['outcome', decision.outcome, 3],
            ['context', decision.context, 2],
          ],
          () => ({ type: 'decision', ...decisionEntry(decision) }),
        );
      }
    }
    return hits
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
      .slice(0, options.limit)
      .map((h) => h.entry);
  }

  /**
   * Elements, relations and flow steps whose code refs touch any of these normalized repo-relative files or directories.
   * `storedForm` maps a stored ref path to its repo-relative form ("" or "." for the root).
   */
  findByCode(paths: string[], storedForm: (path: string) => string = normalizeCodePath): FoundByCode {
    const touches = (ref: CodeRef) => {
      const stored = storedForm(ref.path);
      if (stored === '.' || stored === '') return paths;
      return paths.filter((p) => !p || stored === p || stored.startsWith(`${p}/`) || p.startsWith(`${stored}/`));
    };
    const matchedPaths = new Set<string>();
    const pick = (refs: CodeRef[]) => {
      const hit = refs.filter((r) => {
        const ps = touches(r);
        ps.forEach((p) => matchedPaths.add(p));
        return ps.length > 0;
      });
      return hit.length ? hit : undefined;
    };
    const elements = this.model.elements.flatMap((e) => {
      const refs = pick(e.codeRefs);
      return refs ? [{ ...compact(e), codeRefs: refs }] : [];
    });
    const relations = this.model.relations.flatMap((r) => {
      const refs = pick(r.codeRefs);
      return refs ? [{ ...compactRelation(r), codeRefs: refs }] : [];
    });
    const flowSteps = this.model.flows.flatMap((f) =>
      f.steps.flatMap((s, i) => {
        const refs = pick(s.codeRefs);
        return refs ? [{ flowId: f.id, flowName: f.name, step: i + 1, from: s.from, to: s.to, label: s.label, codeRefs: refs }] : [];
      }),
    );
    return { elements, relations, flowSteps, unmatchedPaths: paths.filter((p) => !matchedPaths.has(p)) };
  }
}

export interface FoundByCode {
  elements: (CompactElement & { codeRefs: CodeRef[] })[];
  relations: (Record<string, unknown> & { codeRefs: CodeRef[] })[];
  flowSteps: { flowId: string; flowName: string; step: number; from: string; to: string; label: string; codeRefs: CodeRef[] }[];
  unmatchedPaths: string[];
}

/** Drops undefined values, empty strings and empty arrays so tool output stays small. */
export function pruned<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(([, v]) => v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0)),
  ) as T;
}
