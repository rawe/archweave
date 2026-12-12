import { useRef, useState } from 'react';
import { Link2, X } from 'lucide-react';
import { DECISION_STATUS_LABEL } from '../../shared/decisions.ts';
import type { Decision, Requirement } from '../../shared/model.ts';
import { REQUIREMENT_STATUS_LABEL } from '../../shared/requirements.ts';
import { Picker, type PickItem } from '../chrome/Picker.tsx';
import { Tip } from '../chrome/primitives.tsx';
import { StatusIcon } from '../decisions/glyph.tsx';
import { Section } from '../inspector/fields.tsx';
import { openDecision, openRequirement, useStore } from '../state/store.ts';
import { patchRequirement } from './actions.ts';
import { RequirementStatusIcon } from './glyph.tsx';

/** Both inspectors edit the same list of ids, stored on the requirement. */
export function DecisionRequirements({ decision }: { decision: Decision }) {
  const requirements = useStore((s) => s.model.requirements);
  return (
    <RecordLinks
      type="requirement"
      items={requirements.map((r) => ({
        id: r.id, label: r.title, detail: REQUIREMENT_STATUS_LABEL[r.status],
        icon: <RequirementStatusIcon status={r.status} size={13} />, linked: r.decisions.includes(decision.id),
      }))}
      onOpen={openRequirement}
      onLink={(id) => patchRequirement(id, { addDecisions: [decision.id] })}
      onUnlink={(id) => patchRequirement(id, { removeDecisions: [decision.id] })}
    />
  );
}

export function RequirementDecisions({ requirement }: { requirement: Requirement }) {
  const decisions = useStore((s) => s.model.decisions);
  return (
    <RecordLinks
      type="decision"
      items={decisions.map((d) => ({
        id: d.id, label: d.title, detail: DECISION_STATUS_LABEL[d.status],
        icon: <StatusIcon status={d.status} size={13} />, linked: requirement.decisions.includes(d.id),
      }))}
      onOpen={openDecision}
      onLink={(id) => patchRequirement(requirement.id, { addDecisions: [id] })}
      onUnlink={(id) => patchRequirement(requirement.id, { removeDecisions: [id] })}
    />
  );
}

function RecordLinks({
  type, items, onOpen, onLink, onUnlink,
}: {
  type: 'requirement' | 'decision';
  items: (PickItem & { linked: boolean })[];
  onOpen: (id: string) => void;
  onLink: (id: string) => void;
  onUnlink: (id: string) => void;
}) {
  const [picking, setPicking] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  if (!items.length) return null;
  const linked = items.filter((item) => item.linked);
  return (
    <Section
      label={type === 'requirement' ? 'Requirements' : 'Related decisions'}
      action={linked.length < items.length && (
        <button ref={anchor} type="button" className="section-action" aria-haspopup="dialog" onClick={() => setPicking(true)}>
          <Link2 size={13} strokeWidth={1.8} aria-hidden />
          Link
        </button>
      )}
    >
      {linked.length > 0 && (
        <ul className="rel-list">
          {linked.map((item) => (
            <li className="rel-row-wrap" key={item.id}>
              <button type="button" className="rel-row" onClick={() => onOpen(item.id)}>
                {item.icon}
                <span className="rel-text">
                  <span className="rel-name">{item.label}</span>{' '}
                  <span className="rel-verb">{item.detail}</span>
                </span>
              </button>
              <Tip label="Unlink" side="left">
                <button type="button" className="row-remove" aria-label={`Unlink ${item.label}`} onClick={() => onUnlink(item.id)}>
                  <X size={13} strokeWidth={1.8} />
                </button>
              </Tip>
            </li>
          ))}
        </ul>
      )}
      {picking && (
        <Picker
          anchor={anchor}
          placeholder={`Link a ${type}…`}
          items={items.filter((item) => !item.linked)}
          onPick={(item) => onLink(item.id)}
          onClose={() => setPicking(false)}
        />
      )}
    </Section>
  );
}
