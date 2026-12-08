import { useRef, useState } from 'react';
import { Link2, Plus, Trash, X } from 'lucide-react';
import { DECISION_STATUS_LABEL } from '../../shared/decisions.ts';
import { DECISION_STATUSES, type Decision, type DecisionStatus } from '../../shared/model.ts';
import { Picker } from '../chrome/Picker.tsx';
import { Tip } from '../chrome/primitives.tsx';
import { InlineText, MarkdownField, Section, Segmented } from '../inspector/fields.tsx';
import { Documents } from '../inspector/sections.tsx';
import { relativeTime } from '../lib/format.ts';
import { KindIcon } from '../lib/kinds.tsx';
import { scopePath, type ModelIndex } from '../state/selectors.ts';
import { openDecision, useStore } from '../state/store.ts';
import { copyDecisionLink, deleteDecision, patchDecision } from './actions.ts';
import { AboutChips } from './DecisionRow.tsx';
import { StatusIcon, statusTip } from './glyph.tsx';

const OUTCOME: Record<DecisionStatus, { label: string; placeholder: string }> = {
  open: { label: 'Answer', placeholder: 'The answer, once there is one' },
  assumed: { label: 'Assumption', placeholder: 'What was assumed, and why' },
  decided: { label: 'Decision', placeholder: 'What was decided, and why' },
  superseded: { label: 'Outcome', placeholder: 'What had been decided' },
  dropped: { label: 'Outcome', placeholder: 'Why it no longer applies' },
};

const STATUS_OPTIONS = DECISION_STATUSES.map((status) => ({ value: status, label: DECISION_STATUS_LABEL[status], tip: statusTip(status) }));

/** "2 h ago", "yesterday", "on Dec 8". */
function when(iso: string): string {
  const text = relativeTime(iso);
  return /ago$|now$|yesterday$/.test(text) ? text : `on ${text}`;
}

export function DecisionInspector({ decision, index }: { decision: Decision; index: ModelIndex }) {
  const patch = (p: Parameters<typeof patchDecision>[1]) => patchDecision(decision.id, p);
  const outcome = OUTCOME[decision.status];
  return (
    <div className="inspector-body">
      <header className="insp-head">
        <div className="insp-title-row is-top">
          <span className="insp-kind dec-insp-glyph">
            <StatusIcon status={decision.status} size={17} />
          </span>
          <InlineText className="insp-name" value={decision.title} label="Title" allowEmpty={false} maxLength={200} onCommit={(title) => patch({ title })} />
        </div>
      </header>
      <Segmented label="Status" className="dec-status" value={decision.status} options={STATUS_OPTIONS} onChange={(status) => patch({ status })} />

      <About decision={decision} index={index} />
      <Section label="Context">
        <MarkdownField value={decision.context} onCommit={(context) => patch({ context })} placeholder="Why it came up, the options considered" label="Context" />
      </Section>
      <Section label={outcome.label}>
        <MarkdownField value={decision.outcome} onCommit={(value) => patch({ outcome: value })} placeholder={outcome.placeholder} label={outcome.label} />
      </Section>
      {(decision.status === 'superseded' || decision.supersededBy) && <SupersededBy decision={decision} />}
      <Replaces decision={decision} />
      <Documents type="decision" id={decision.id} label="Mentioned in" />

      <p className="dec-insp-dates">
        Recorded by {decision.author === 'agent' ? 'the agent' : 'you'} {when(decision.createdAt)}
        {decision.decidedAt && <> · decided {when(decision.decidedAt)}</>}
      </p>
      <footer className="insp-foot">
        <button type="button" className="foot-btn" onClick={() => copyDecisionLink(decision)}>
          <Link2 size={14} strokeWidth={1.7} aria-hidden />
          Copy link
        </button>
        <span className="foot-spacer" />
        <Tip label="Delete" side="top">
          <button type="button" className="foot-btn is-danger" aria-label={`Delete ${decision.title}`} onClick={() => deleteDecision(decision)}>
            <Trash size={14} strokeWidth={1.7} />
          </button>
        </Tip>
      </footer>
    </div>
  );
}

/** The elements it is about; none means the whole project. */
function About({ decision, index }: { decision: Decision; index: ModelIndex }) {
  const [picking, setPicking] = useState(false);
  const addRef = useRef<HTMLButtonElement>(null);
  const candidates = [...index.byId.values()].filter((e) => !decision.about.includes(e.id));
  return (
    <Section
      label="About"
      action={
        candidates.length > 0 ? (
          <button ref={addRef} type="button" className="section-action" onClick={() => setPicking(true)}>
            <Plus size={13} strokeWidth={1.8} aria-hidden />
            Add
          </button>
        ) : undefined
      }
    >
      {decision.about.length ? (
        <div className="chips">
          <AboutChips decision={decision} index={index} onRemove={(id) => patchDecision(decision.id, { removeAbout: [id] })} />
        </div>
      ) : (
        <p className="dec-insp-quiet">The whole project</p>
      )}
      {picking && (
        <Picker
          anchor={addRef}
          placeholder="About…"
          items={candidates.map((e) => ({ id: e.id, label: e.name, detail: scopePath(e, index) || undefined, icon: <KindIcon kind={e.kind} size={13} /> }))}
          onClose={() => setPicking(false)}
          onPick={(item) => patchDecision(decision.id, { addAbout: [item.id] })}
        />
      )}
    </Section>
  );
}

/** The decision that replaced this one, and a way to choose it. */
function SupersededBy({ decision }: { decision: Decision }) {
  const decisions = useStore((s) => s.model.decisions);
  const [picking, setPicking] = useState(false);
  const pickRef = useRef<HTMLButtonElement>(null);
  const successor = decisions.find((d) => d.id === decision.supersededBy);
  // A decision cannot be replaced by itself or by one it already replaces, directly or further down.
  const replaced = new Set<string>([decision.id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const d of decisions) if (d.supersededBy && replaced.has(d.supersededBy) && !replaced.has(d.id)) (replaced.add(d.id), (grew = true));
  }
  return (
    <Section
      label="Superseded by"
      action={
        <button ref={pickRef} type="button" className="section-action" onClick={() => setPicking(true)}>
          {successor ? 'Change' : 'Choose'}
        </button>
      }
    >
      {successor ? (
        <ul className="rel-list">
          <li className="rel-row-wrap">
            <button type="button" className="rel-row" onClick={() => openDecision(successor.id)}>
              <StatusIcon status={successor.status} size={13} className="rel-kind" />
              <span className="rel-text">
                <span className="rel-name">{successor.title}</span>
              </span>
            </button>
            <Tip label="Clear" side="left">
              <button type="button" className="row-remove" aria-label="Clear the successor" onClick={() => patchDecision(decision.id, { supersededBy: null })}>
                <X size={13} strokeWidth={1.8} />
              </button>
            </Tip>
          </li>
        </ul>
      ) : (
        <p className="dec-insp-quiet">Not chosen yet</p>
      )}
      {picking && (
        <Picker
          anchor={pickRef}
          placeholder="Superseded by…"
          items={decisions
            .filter((d) => !replaced.has(d.id))
            .map((d) => ({ id: d.id, label: d.title, detail: DECISION_STATUS_LABEL[d.status], icon: <StatusIcon status={d.status} size={13} /> }))}
          onClose={() => setPicking(false)}
          onPick={(item) => patchDecision(decision.id, { supersededBy: item.id })}
        />
      )}
    </Section>
  );
}

/** The decisions this one replaced. Absent when there are none. */
function Replaces({ decision }: { decision: Decision }) {
  const decisions = useStore((s) => s.model.decisions);
  const earlier = decisions.filter((d) => d.supersededBy === decision.id);
  if (!earlier.length) return null;
  return (
    <Section label="Replaces">
      <ul className="rel-list">
        {earlier.map((d) => (
          <li key={d.id} className="rel-row-wrap">
            <button type="button" className="rel-row" onClick={() => openDecision(d.id)}>
              <StatusIcon status={d.status} size={13} className="rel-kind" />
              <span className="rel-text">
                <span className="rel-name dec-struck">{d.title}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Section>
  );
}
