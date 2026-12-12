import { useState } from 'react';
import { ArrowUpRight, ChevronRight } from 'lucide-react';
import type { Element, Requirement } from '../../shared/model.ts';
import { REQUIREMENT_STATUS_LABEL, requirementsFor, requirementsWithin } from '../../shared/requirements.ts';
import { AddToElement } from '../inspector/ElementScope.tsx';
import { Section } from '../inspector/fields.tsx';
import { cx } from '../lib/dom.ts';
import { plural } from '../lib/format.ts';
import { openRequirement, openRequirementsAbout, useStore } from '../state/store.ts';
import { patchRequirement } from './actions.ts';
import { RequirementGlyph, RequirementIcon } from './glyph.tsx';
import { RequirementDraft } from './RequirementDraft.tsx';

export function ElementRequirements({ el }: { el: Element }) {
  const model = useStore((s) => s.model);
  const [draft, setDraft] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const applicable = requirementsFor(model, el.id);
  const own = applicable.filter((r) => r.about.includes(el.id));
  const inherited = applicable.filter((r) => !r.about.includes(el.id));
  const covered = new Set(applicable.map((r) => r.id));
  const inside = requirementsWithin(model, el.id).filter((r) => !covered.has(r.id)).length;
  return (
    <Section
      label="Requirements"
      action={
        <AddToElement
          noun="requirement"
          create={[{ label: 'New requirement', icon: RequirementIcon, onSelect: () => setDraft(true) }]}
          options={model.requirements.filter((r) => !r.about.includes(el.id)).map((r) => ({
            id: r.id, label: r.title, detail: r.about.length ? REQUIREMENT_STATUS_LABEL[r.status] : 'Whole project → here only',
            icon: <RequirementGlyph status={r.status} size={13} />,
          }))}
          onAdd={(id) => patchRequirement(id, { addAbout: [el.id] })}
        />
      }
    >
      {own.length > 0 && <Rows items={own} />}
      {draft && <RequirementDraft about={el.id} onDone={() => setDraft(false)} />}
      {inherited.length > 0 && (
        <div>
          <button type="button" className="fold" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            <ChevronRight className={cx('fold-chev', expanded && 'is-open')} size={12} strokeWidth={1.8} aria-hidden />
            {inherited.length} inherited
          </button>
          {expanded && <Rows items={inherited} />}
        </div>
      )}
      {own.length + inside > 0 && (
        <button type="button" className="fold dec-inside" onClick={() => openRequirementsAbout(el.id)}>
          {inside ? `${plural(inside, 'requirement')} inside` : 'Show in list'}
          <ArrowUpRight size={12} strokeWidth={1.8} aria-hidden />
        </button>
      )}
    </Section>
  );
}

function Rows({ items }: { items: Requirement[] }) {
  const unseen = useStore((s) => s.unseen);
  return (
    <ul className="rel-list">
      {items.map((r) => (
        <li key={r.id} className="rel-row-wrap">
          <button type="button" className="rel-row" onClick={() => openRequirement(r.id)}>
            <RequirementGlyph status={r.status} size={13} />
            <span className="rel-text">
              <span className="rel-name">{r.title}</span>
            </span>
            {unseen[`requirement:${r.id}`] && <span className="dot-agent" aria-label="Changed by the agent" />}
          </button>
        </li>
      ))}
    </ul>
  );
}
