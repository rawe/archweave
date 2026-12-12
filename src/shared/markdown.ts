/**
 * Markdown and Mermaid writing shared by the architecture export (server) and document embeds (server and browser).
 * Everything here is pure text in, text out.
 */
import type { Element, Field, Flow } from './model.ts';

/** Collapses line breaks, for text that must stay on one line (table cells, list entries, Mermaid labels). */
export function oneLine(text: string): string {
  return text.replace(/\s*\n\s*/g, ' ').trim();
}

/** One table cell: a single line with pipes escaped. */
export function cell(text: string): string {
  return oneLine(text).replace(/\|/g, '\\|');
}

/** A fenced code block; a longer fence when the content itself holds one. */
export function codeFence(content: string, language: string): string {
  const ticks = content.includes('```') ? '````' : '```';
  return `${ticks}${language}\n${content}\n${ticks}`;
}

export function mermaidFence(diagram: string): string {
  return codeFence(diagram, 'mermaid');
}

const MERMAID_ENTITIES: Record<string, string> = {
  '"': '#quot;',
  '#': '#35;',
  ';': '#59;',
  '<': '#lt;',
  '>': '#gt;',
  '&': '#amp;',
  '{': '#123;',
  '}': '#125;',
  '|': '#124;',
  '`': '#96;',
  '%': '#37;',
};

/** One line of Mermaid text with every character that can end a label or start syntax written as an entity code. */
export function mermaidText(value: string): string {
  return oneLine(value).replace(/["#;<>&{}|`%]/g, (c) => MERMAID_ENTITIES[c]!);
}

/** A Mermaid sequence diagram of a flow: participants in order of first appearance, schemas carried in brackets. */
export function sequenceDiagram(flow: Flow, byId: ReadonlyMap<string, Element>): string {
  const ids = new Map<string, string>();
  const lines = ['sequenceDiagram'];
  for (const step of flow.steps) {
    for (const id of [step.from, step.to]) {
      if (ids.has(id)) continue;
      ids.set(id, `p${ids.size}`);
      const element = byId.get(id);
      lines.push(`  ${element?.kind === 'actor' ? 'actor' : 'participant'} ${ids.get(id)} as ${mermaidText(element?.name ?? id)}`);
    }
  }
  for (const step of flow.steps) {
    const schemas = step.schemaIds.map((d) => byId.get(d)?.name ?? d);
    lines.push(`  ${ids.get(step.from)}->>${ids.get(step.to)}: ${mermaidText(step.label + (schemas.length ? ` [${schemas.join(', ')}]` : ''))}`);
  }
  return lines.join('\n');
}

/** The fields of a schema as a Markdown table; a field that refs another schema names it after the type. */
export function fieldTable(fields: readonly Field[], byId: ReadonlyMap<string, Element>): string {
  const rows = fields.map((f) => {
    const ref = f.ref ? byId.get(f.ref) : undefined;
    const type = `\`${cell(f.type || '—')}\`${ref ? ` → ${cell(ref.name)}` : ''}`;
    return `| ${cell(f.name)}${f.optional ? ' (optional)' : ''} | ${type} | ${cell(f.description ?? '')} |`;
  });
  return ['| Field | Type | Description |', '| --- | --- | --- |', ...rows].join('\n');
}
