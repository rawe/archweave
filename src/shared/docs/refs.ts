/**
 * References from a document to the things it talks about: model items, diagrams, requirements, decisions and other documents.
 * A reference names its target by type and id only, so it follows renames and can outlive its target;
 * `describeRef` says whether the target still exists and what to call it now.
 */
import type { Model } from '../model.ts';

export const REF_TYPES = ['element', 'relation', 'flow', 'diagram', 'decision', 'requirement', 'doc'] as const;
export type RefType = (typeof REF_TYPES)[number];

export interface ItemRef {
  type: RefType;
  id: string;
}

const SCHEME = 'archweave:';

/** `archweave:<type>/<id>`, with the id URI-encoded, so it can stand as a link target in Markdown or HTML. */
export function formatRef(ref: ItemRef): string {
  return `${SCHEME}${ref.type}/${encodeURIComponent(ref.id)}`;
}

/** The reference a URI stands for, or undefined for anything that is not an ArchWeave reference. */
export function parseRef(uri: string): ItemRef | undefined {
  if (!uri.startsWith(SCHEME)) return undefined;
  const rest = uri.slice(SCHEME.length);
  const slash = rest.indexOf('/');
  const type = rest.slice(0, slash) as RefType;
  if (slash < 0 || !REF_TYPES.includes(type)) return undefined;
  try {
    const id = decodeURIComponent(rest.slice(slash + 1));
    return id ? { type, id } : undefined;
  } catch {
    return undefined;
  }
}

/** A link target: the referenced item and, for a link into a page, the block it points at. */
export interface LinkTarget {
  ref: ItemRef;
  block?: string;
}

/** `archweave:doc/<id>#<block>` for a block of a page; any other link as `formatRef` writes it. */
export function formatLink({ ref, block }: LinkTarget): string {
  return block && ref.type === 'doc' ? `${formatRef(ref)}#${block}` : formatRef(ref);
}

/** What a link points at, or undefined for anything that is not an ArchWeave reference. Only page links keep a block. */
export function parseLink(uri: string): LinkTarget | undefined {
  const [target, block] = uri.split('#') as [string, string?];
  const ref = parseRef(target);
  if (!ref) return undefined;
  return block && ref.type === 'doc' ? { ref, block } : { ref };
}

export function sameRef(a: ItemRef, b: ItemRef): boolean {
  return a.type === b.type && a.id === b.id;
}

/** How a document concept finds its documents by id; ArchWeave itself knows none. */
export type DocLookup = (id: string) => { name: string } | undefined;

export interface RefInfo {
  exists: boolean;
  /** The target's current name; its id when it no longer exists. */
  name: string;
  /** A short kind word: the element kind ("service", "schema"), "relation", "flow", "diagram", "requirement", "decision" or "doc". */
  label: string;
}

export type RefModel = Pick<Model, 'elements' | 'relations' | 'flows' | 'diagrams' | 'decisions' | 'requirements'>;

export function describeRef(model: RefModel, ref: ItemRef, docs?: DocLookup): RefInfo {
  const missing = (label: string): RefInfo => ({ exists: false, name: ref.id, label });
  switch (ref.type) {
    case 'element': {
      const el = model.elements.find((e) => e.id === ref.id);
      return el ? { exists: true, name: el.name, label: el.kind } : missing('element');
    }
    case 'relation': {
      const rel = model.relations.find((r) => r.id === ref.id);
      if (!rel) return missing('relation');
      const name = (id: string) => model.elements.find((e) => e.id === id)?.name ?? id;
      return { exists: true, name: rel.label || `${name(rel.from)} → ${name(rel.to)}`, label: 'relation' };
    }
    case 'flow': {
      const flow = model.flows.find((f) => f.id === ref.id);
      return flow ? { exists: true, name: flow.name, label: 'flow' } : missing('flow');
    }
    case 'diagram': {
      const diagram = model.diagrams.find((d) => d.id === ref.id);
      return diagram ? { exists: true, name: diagram.name, label: 'diagram' } : missing('diagram');
    }
    case 'requirement': {
      const requirement = model.requirements.find((r) => r.id === ref.id);
      return requirement ? { exists: true, name: requirement.title, label: 'requirement' } : missing('requirement');
    }
    case 'decision': {
      const decision = model.decisions.find((d) => d.id === ref.id);
      return decision ? { exists: true, name: decision.title, label: 'decision' } : missing('decision');
    }
    case 'doc': {
      const doc = docs?.(ref.id);
      return doc ? { exists: true, name: doc.name, label: 'doc' } : missing('doc');
    }
  }
}

/** The sentence a document shows where a referenced item used to be. */
export function missingText(ref: ItemRef): string {
  const what = { element: 'element', relation: 'relation', flow: 'flow', diagram: 'diagram', decision: 'decision', requirement: 'requirement', doc: 'document' }[ref.type];
  return `This ${what} no longer exists`;
}
