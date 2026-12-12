/**
 * An embedded item as Markdown, for documents exported as Markdown files. Drawn diagrams become SVG files
 * beside the document (returned in `assets`, keyed by their path relative to it); everything else is text.
 * No headings: the document around the embed owns its outline.
 */
import { aboutNames, DECISION_STATUS_LABEL, elementDecisions } from '../decisions.ts';
import { buildScene, renderSvg } from '../diagram/scene.ts';
import { LIGHT_THEME } from '../diagram/theme.ts';
import { KIND_LABEL, RELATION_VERB } from '../labels.ts';
import { cell, codeFence, fieldTable, mermaidFence, oneLine, sequenceDiagram } from '../markdown.ts';
import { REQUIREMENT_STATUS_LABEL } from '../requirements.ts';
import { listRows } from './lists.ts';
import type { Diagram, Element, Model, DocEmbed } from '../model.ts';
import { resolveView } from './embeds.ts';
import { missingText } from './refs.ts';

export interface EmbedMarkdownOptions {
  /** Where the diagram's file goes, relative to the document. Default `assets/<diagram id>.svg`. */
  assetPath?: (diagram: Diagram) => string;
  /** The diagram as SVG text. Default the shared renderer, light, on white, without embedded fonts. */
  renderSvg?: (diagram: Diagram) => string;
}

export interface EmbedMarkdown {
  markdown: string;
  /** Relative path → file content (SVG text). */
  assets: Record<string, string>;
}

export function embedMarkdown(model: Model, ref: DocEmbed['item'], view?: string, options: EmbedMarkdownOptions = {}): EmbedMarkdown {
  if (!('id' in ref)) {
    const rows = listRows(model, ref);
    const heading = ref.type === 'requirements' ? '| Requirement | Status | Applies to |' : '| Decision | Status | About |';
    const markdown = rows.length
      ? [heading, '| --- | --- | --- |', ...rows.map((r) => `| ${cell(r.title)} | ${r.status} | ${cell(r.about)} |`)].join('\n')
      : `_No matching ${ref.type}._`;
    return { markdown, assets: {} };
  }
  const resolved = resolveView(model, ref, view);
  if (!resolved) return { markdown: `_${missingText(ref)}._`, assets: {} };
  const byId = new Map(model.elements.map((e) => [e.id, e]));
  const nameOf = (id: string) => byId.get(id)?.name ?? id;
  const text = (markdown: string): EmbedMarkdown => ({ markdown: markdown.replace(/\n{3,}/g, '\n\n').trim(), assets: {} });

  if (ref.type === 'diagram') {
    const diagram = model.diagrams.find((d) => d.id === ref.id)!;
    const path = options.assetPath?.(diagram) ?? `assets/${diagram.id}.svg`;
    const svg = options.renderSvg?.(diagram) ?? renderSvg(buildScene(diagram, model, LIGHT_THEME), { background: 'white', padding: 24 });
    return { markdown: `![${diagram.name.replace(/[[\]\\]/g, '\\$&')}](${encodeURI(path)})`, assets: { [path]: svg } };
  }

  if (ref.type === 'flow') {
    const flow = model.flows.find((f) => f.id === ref.id)!;
    if (!flow.steps.length) return text('_No steps yet._');
    if (resolved === 'sequence') return text(mermaidFence(sequenceDiagram(flow, byId)));
    return text(
      flow.steps
        .map((s, i) => {
          const schemas = s.schemaIds.map(nameOf);
          return `${i + 1}. **${nameOf(s.from)} → ${nameOf(s.to)}**: ${oneLine(s.label)}${s.description ? ` — ${oneLine(s.description)}` : ''}${schemas.length ? ` (schemas: ${schemas.join(', ')})` : ''}`;
        })
        .join('\n'),
    );
  }

  if (ref.type === 'relation') {
    const rel = model.relations.find((r) => r.id === ref.id)!;
    const facts = [RELATION_VERB[rel.kind], rel.status !== 'built' ? rel.status : undefined, rel.technology].filter(Boolean);
    const schemas = rel.schemaIds.map(nameOf);
    return text(
      [
        `**${nameOf(rel.from)} → ${nameOf(rel.to)}**${rel.label ? `: ${oneLine(rel.label)}` : ''}`,
        facts.join(' · '),
        rel.description.trim(),
        schemas.length ? `Schemas: ${schemas.join(', ')}.` : '',
      ].join('\n\n'),
    );
  }

  if (ref.type === 'requirement') {
    const r = model.requirements.find((r) => r.id === ref.id)!;
    return text([REQUIREMENT_STATUS_LABEL[r.status], r.about.length ? `Applies to ${r.about.map(nameOf).join(', ')}` : 'Whole project', r.description].join('\n\n'));
  }

  if (ref.type === 'decision') {
    const decision = model.decisions.find((d) => d.id === ref.id)!;
    return text([`**${oneLine(decision.title)}**`, DECISION_STATUS_LABEL[decision.status], decision.outcome.trim()].join('\n\n'));
  }

  const el = byId.get(ref.id)!;
  switch (resolved) {
    case 'fields':
      return text(el.fields.length ? fieldTable(el.fields, byId) : '_No fields yet._');
    case 'example':
      return text(el.example?.trim() ? codeFence(el.example.trim(), el.format ?? '') : '_No example yet._');
    case 'children': {
      const children = model.elements.filter((e) => e.parentId === el.id);
      if (!children.length) return text(`_${el.name} contains nothing yet._`);
      return text(['| Name | Kind | Summary |', '| --- | --- | --- |', ...children.map((c) => `| ${cell(c.name)} | ${KIND_LABEL[c.kind]} | ${cell(c.summary)} |`)].join('\n'));
    }
    case 'relations': {
      const rows = relationRows(model, el);
      if (!rows.length) return text(`_${el.name} has no relations yet._`);
      return text(
        ['| Direction | Element | Relation |', '| --- | --- | --- |', ...rows.map((r) => `| ${r.out ? 'Out' : 'In'} | ${cell(r.other.name)} | ${cell(r.text)} |`)].join('\n'),
      );
    }
    case 'decisions': {
      const decisions = elementDecisions(model, el.id);
      if (!decisions.length) return text('_No decisions yet._');
      return text(
        ['| Decision | Status | About |', '| --- | --- | --- |', ...decisions.map((d) => `| ${cell(d.title)} | ${DECISION_STATUS_LABEL[d.status]} | ${cell(aboutNames(d, byId).join(', '))} |`)].join('\n'),
      );
    }
    default:
      return text(cardMarkdown(el, byId));
  }
}

function cardMarkdown(el: Element, byId: ReadonlyMap<string, Element>): string {
  const owner = el.parentId ? byId.get(el.parentId) : undefined;
  const facts =
    el.kind === 'schema'
      ? [el.format ? `\`${el.format}\`` : undefined, el.status !== 'built' ? el.status : undefined, owner ? `defined in ${owner.name}` : undefined]
      : [KIND_LABEL[el.kind], el.status !== 'built' ? el.status : undefined, el.technology];
  const parts = [facts.filter(Boolean).join(' · '), el.summary, el.description.trim()];
  if (el.kind === 'schema') {
    if (el.fields.length) parts.push(fieldTable(el.fields, byId));
    if (el.example?.trim()) parts.push(codeFence(el.example.trim(), el.format ?? ''));
  }
  return parts.filter(Boolean).join('\n\n');
}

export interface RelationRow {
  /** True when the element is the relation's source. */
  out: boolean;
  other: Element;
  /** The verb and the label: "calls · places order". */
  text: string;
  relationId: string;
}

/** The relations of an element, outgoing first, each with its other end; shared by the Markdown and the web view. */
export function relationRows(model: Pick<Model, 'elements' | 'relations'>, el: Element): RelationRow[] {
  const byId = new Map(model.elements.map((e) => [e.id, e]));
  const row = (out: boolean, r: Model['relations'][number]): RelationRow | undefined => {
    const other = byId.get(out ? r.to : r.from);
    return other && { out, other, text: [RELATION_VERB[r.kind], r.label].filter(Boolean).join(' · '), relationId: r.id };
  };
  return [
    ...model.relations.filter((r) => r.from === el.id).map((r) => row(true, r)),
    ...model.relations.filter((r) => r.to === el.id && r.from !== el.id).map((r) => row(false, r)),
  ].filter((r) => !!r);
}
