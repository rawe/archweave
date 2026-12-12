/**
 * The read-only views a document shows model items through. They draw from the live model, so a document
 * changes when its sources change, and use plain elements without handlers, so the same markup serves exports.
 */
import { useMemo, type CSSProperties } from 'react';
import { Link2 } from 'lucide-react';
import { buildScene, renderSvg } from '../../../shared/diagram/scene.ts';
import { LIGHT_THEME, THEMES } from '../../../shared/diagram/theme.ts';
import { relationRows } from '../../../shared/docs/embedMarkdown.ts';
import { aboutNames, DECISION_STATUS_LABEL, elementDecisions, outcomeLabel } from '../../../shared/decisions.ts';
import { REQUIREMENT_STATUS_LABEL } from '../../../shared/requirements.ts';
import type { Decision, Diagram, Element, Flow, Relation, Requirement } from '../../../shared/model.ts';
import { StatusIcon } from '../../decisions/glyph.tsx';
import { languageFor, highlightLines } from '../../code/highlight.ts';
import { Markdown } from '../../inspector/fields.tsx';
import { KIND_LABEL, KindIcon, RELATION_VERB } from '../../lib/kinds.tsx';
import { useTheme } from '../../lib/theme.ts';
import { useIndex } from '../../state/selectors.ts';
import { useStore } from '../../state/store.ts';

/**
 * A drawn diagram, rendered by the shared scene code exactly as the editor and the image route draw it: in the
 * app's theme on the canvas colour, or for a static export in the light theme on white.
 */
export function DiagramImage({ diagram, still }: { diagram: Diagram; still: boolean }) {
  const elements = useStore((s) => s.model.elements);
  const flows = useStore((s) => s.model.flows);
  const diagrams = useStore((s) => s.model.diagrams);
  const theme = useTheme();
  const svg = useMemo(
    () => renderSvg(buildScene(diagram, { elements, flows, diagrams }, still ? LIGHT_THEME : THEMES[theme]), { background: still ? 'white' : 'canvas', padding: 20 }),
    [diagram, elements, flows, diagrams, theme, still],
  );
  // On screen a wide drawing shrinks only so far and then scrolls sideways, so its text stays readable.
  const width = Number(/width="([\d.]+)"/.exec(svg)?.[1] ?? 0);
  return <div className={still ? 'embed-diagram is-still' : 'embed-diagram'} style={{ '--w': `${width}px` } as CSSProperties} data-raster="" dangerouslySetInnerHTML={{ __html: svg }} />;
}

export function FlowSteps({ flow }: { flow: Flow }) {
  const index = useIndex();
  const name = (id: string) => index.byId.get(id)?.name ?? id;
  const withSchemas = flow.steps.some((s) => s.schemaIds.length);
  if (!flow.steps.length) return <p className="embed-empty">No steps yet</p>;
  return (
    <table className="embed-table">
      <thead>
        <tr>
          <th className="embed-num">#</th>
          <th>From → to</th>
          <th>Step</th>
          {withSchemas && <th>Schemas</th>}
        </tr>
      </thead>
      <tbody>
        {flow.steps.map((s, i) => (
          <tr key={i}>
            <td className="embed-num">{i + 1}</td>
            <td>
              {name(s.from)} → {name(s.to)}
            </td>
            <td>
              {s.label}
              {s.description && <div className="embed-quiet">{s.description}</div>}
            </td>
            {withSchemas && <td>{s.schemaIds.map(name).join(', ')}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Field rows in the look of the schema card: name, optional mark, mono type, and the schema a field links to. */
export function SchemaFields({ el }: { el: Element }) {
  const index = useIndex();
  if (!el.fields.length) return <p className="embed-empty">No fields yet</p>;
  const described = el.fields.some((f) => f.description);
  return (
    <table className="embed-table embed-fields">
      <thead>
        <tr>
          <th>Field</th>
          <th>Type</th>
          {described && <th>Description</th>}
        </tr>
      </thead>
      <tbody>
        {el.fields.map((f, i) => (
          <tr key={`${i}-${f.name}`}>
            <td className="embed-field-name">
              {f.name}
              {f.optional && <span className="embed-opt">?</span>}
            </td>
            <td>
              <span className="mono embed-field-type">{f.type}</span>
              {f.ref && (
                <span className="embed-ref">
                  <Link2 size={12} strokeWidth={1.9} aria-hidden />
                  {index.byId.get(f.ref)?.name ?? f.ref}
                </span>
              )}
            </td>
            {described && <td className="embed-quiet">{f.description}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function SchemaExample({ el }: { el: Element }) {
  const html = useMemo(() => (el.example?.trim() ? highlightLines(el.example.trim(), languageFor('', el.format)).join('\n') : ''), [el.example, el.format]);
  if (!html) return <p className="embed-empty">No example yet</p>;
  return (
    <pre className="embed-code">
      <code className="mono" dangerouslySetInnerHTML={{ __html: html }} />
    </pre>
  );
}

/** Kind, status and technology of an element, its summary, and its description rendered from Markdown. */
export function ElementCard({ el }: { el: Element }) {
  const index = useIndex();
  const owner = el.parentId ? index.byId.get(el.parentId) : undefined;
  const isSchema = el.kind === 'schema';
  const facts = isSchema ? [el.format, owner && `defined in ${owner.name}`] : [KIND_LABEL[el.kind], el.technology];
  return (
    <div className="embed-card">
      <p className="embed-facts">
        {facts.filter(Boolean).join(' · ')}
        {el.status !== 'built' && <span className={`embed-status is-${el.status}`}>{el.status}</span>}
      </p>
      {el.summary && <p className="embed-summary">{el.summary}</p>}
      {el.description.trim() && <Markdown source={el.description} className="embed-markdown" />}
      {isSchema && el.fields.length > 0 && <SchemaFields el={el} />}
      {isSchema && el.example?.trim() && <SchemaExample el={el} />}
    </div>
  );
}

export function ElementChildren({ el }: { el: Element }) {
  const index = useIndex();
  const children = index.children.get(el.id) ?? [];
  if (!children.length) return <p className="embed-empty">{el.name} contains nothing yet</p>;
  return (
    <table className="embed-table">
      <thead>
        <tr>
          <th>Name</th>
          <th>Kind</th>
          <th>Summary</th>
        </tr>
      </thead>
      <tbody>
        {children.map((c) => (
          <tr key={c.id}>
            <td className="embed-named">
              <KindIcon kind={c.kind} size={13} />
              {c.name}
            </td>
            <td>{KIND_LABEL[c.kind]}</td>
            <td className="embed-quiet">{c.summary}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function ElementRelations({ el }: { el: Element }) {
  const model = useStore((s) => s.model);
  const rows = useMemo(() => relationRows(model, el), [model, el]);
  if (!rows.length) return <p className="embed-empty">{el.name} has no relations yet</p>;
  return (
    <table className="embed-table">
      <thead>
        <tr>
          <th>Direction</th>
          <th>Element</th>
          <th>Relation</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={`${r.relationId}-${r.out}`}>
            <td className="embed-quiet">{r.out ? 'Out' : 'In'}</td>
            <td className="embed-named">
              <KindIcon kind={r.other.kind} size={13} />
              {r.other.name}
            </td>
            <td>{r.text}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function RelationCard({ rel }: { rel: Relation }) {
  const index = useIndex();
  const name = (id: string) => index.byId.get(id)?.name ?? id;
  const facts = [RELATION_VERB[rel.kind], rel.technology].filter(Boolean);
  return (
    <div className="embed-card">
      <p className="embed-summary">
        {name(rel.from)} → {name(rel.to)}
        {rel.label && <>: {rel.label}</>}
      </p>
      <p className="embed-facts">
        {facts.join(' · ')}
        {rel.status !== 'built' && <span className={`embed-status is-${rel.status}`}>{rel.status}</span>}
      </p>
      {rel.description.trim() && <Markdown source={rel.description} className="embed-markdown" />}
      {rel.schemaIds.length > 0 && (
        <div className="embed-chips">
          {rel.schemaIds.map((d) => (
            <span key={d} className="chip chip-schema is-small">
              <KindIcon kind="schema" size={11} />
              <span className="chip-text">{name(d)}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** A decision's status with its glyph, the elements it is about, and what was decided or assumed. */
export function DecisionCard({ decision }: { decision: Decision }) {
  const index = useIndex();
  const successor = useStore((s) => (decision.supersededBy ? s.model.decisions.find((d) => d.id === decision.supersededBy) : undefined));
  const about = aboutNames(decision, index.byId);
  return (
    <div className="embed-card">
      <p className="embed-facts">
        <span className="embed-decision-status">
          <StatusIcon status={decision.status} size={13} />
          {DECISION_STATUS_LABEL[decision.status]}
        </span>
        {about.length > 0 && <span>About {about.join(', ')}</span>}
      </p>
      {decision.outcome.trim() ? (
        <>
          <p className="embed-label">{outcomeLabel(decision.status)}</p>
          <Markdown source={decision.outcome} className="embed-markdown" />
        </>
      ) : (
        decision.status === 'open' && <p className="embed-empty">Not decided yet</p>
      )}
      {successor && <p className="embed-quiet">Superseded by {successor.title}</p>}
    </div>
  );
}

/** What is decided, assumed and still open about an element and everything inside it. */
export function ElementDecisionList({ el }: { el: Element }) {
  const model = useStore((s) => s.model);
  const index = useIndex();
  const decisions = useMemo(() => elementDecisions(model, el.id), [model, el.id]);
  if (!decisions.length) return <p className="embed-empty">No decisions yet</p>;
  return (
    <table className="embed-table">
      <thead>
        <tr>
          <th>Decision</th>
          <th>Status</th>
          <th>About</th>
        </tr>
      </thead>
      <tbody>
        {decisions.map((d) => (
          <tr key={d.id}>
            <td>{d.title}</td>
            <td className="embed-named embed-nowrap">
              <StatusIcon status={d.status} size={13} />
              {DECISION_STATUS_LABEL[d.status]}
            </td>
            <td className="embed-quiet">{aboutNames(d, index.byId).join(', ')}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function RequirementCard({ requirement }: { requirement: Requirement }) {
  const index = useIndex();
  const about = requirement.about.map((id) => index.byId.get(id)?.name ?? id);
  return (
    <div className="embed-card">
      <p className="embed-facts">
        <span>{REQUIREMENT_STATUS_LABEL[requirement.status]}</span>
        <span>{about.length ? `Applies to ${about.join(', ')}` : 'Whole project'}</span>
      </p>
      {requirement.description?.trim() && <Markdown source={requirement.description} className="embed-markdown" />}
    </div>
  );
}
