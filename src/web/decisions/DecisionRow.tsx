import { ArrowRight } from 'lucide-react';
import type { Decision } from '../../shared/model.ts';
import { Tip } from '../chrome/primitives.tsx';
import { cx } from '../lib/dom.ts';
import { relativeTime } from '../lib/format.ts';
import { AboutChips } from '../inspector/ElementScope.tsx';
import type { ModelIndex } from '../state/selectors.ts';
import { openDecision, selectDecision, useStore } from '../state/store.ts';
import { StatusGlyph } from './glyph.tsx';

/** One decision in the list: status, title, what it is about, when, and whether the agent recorded it. */
export function DecisionRow({ decision, index, marked }: { decision: Decision; index: ModelIndex; marked?: string }) {
  const selected = useStore((s) => s.decisionId === decision.id);
  const fresh = useStore((s) => s.fresh[`decision:${decision.id}`]);
  const unseen = useStore((s) => !!s.unseen[`decision:${decision.id}`]);
  const successor = useStore((s) => (decision.supersededBy ? s.model.decisions.find((d) => d.id === decision.supersededBy) : undefined));
  const when = decision.decidedAt ?? decision.createdAt;
  return (
    <li
      className={cx('dec-row', `is-${decision.status}`, selected && 'is-selected')}
      data-decision={decision.id}
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('.dec-about, .dec-successor')) selectDecision(decision.id);
      }}
    >
      {fresh && <span key={fresh} className="dec-ring" aria-hidden />}
      <StatusGlyph status={decision.status} />
      <div className="dec-row-body">
        <button type="button" className="dec-title" aria-current={selected || undefined}>
          {decision.title}
        </button>
        {unseen && <span className="dot-agent dec-unseen" aria-label="Changed by the agent" />}
        {successor && (
          <button type="button" className="dec-successor" onClick={() => openDecision(successor.id)}>
            <ArrowRight size={12} strokeWidth={1.8} aria-hidden />
            {successor.title}
          </button>
        )}
        <AboutChips about={decision.about} index={index} marked={marked} />
      </div>
      <span className="dec-meta">
        {decision.author === 'agent' && (
          <Tip label="Recorded by the agent">
            <span className="dec-author" aria-label="Recorded by the agent" />
          </Tip>
        )}
        <time dateTime={when}>{relativeTime(when)}</time>
      </span>
    </li>
  );
}
