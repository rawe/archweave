import { CircleArrowRight, CircleCheck, CircleDashed, CircleQuestionMark, CircleSlash, Signpost, type LucideIcon } from 'lucide-react';
import { DECISION_STATUS_LABEL, DECISION_STATUS_MEANING } from '../../shared/decisions.ts';
import type { DecisionStatus } from '../../shared/model.ts';
import { Tip } from '../chrome/primitives.tsx';
import { cx } from '../lib/dom.ts';

/** One shape per status, in ink tones only: cobalt and saffron belong to the human and the agent. */
export const STATUS_ICON: Record<DecisionStatus, LucideIcon> = {
  open: CircleQuestionMark,
  assumed: CircleDashed,
  decided: CircleCheck,
  superseded: CircleArrowRight,
  dropped: CircleSlash,
};

/** A decision as a kind of item (links, embeds, search), whatever its status. */
export const DecisionIcon = Signpost;

/** "Decided. Settled. Binding: don't ask again." */
export function statusTip(status: DecisionStatus): string {
  return `${DECISION_STATUS_LABEL[status]}. ${DECISION_STATUS_MEANING[status]}`;
}

export function StatusIcon({ status, size = 14, className }: { status: DecisionStatus; size?: number; className?: string }) {
  const Icon = STATUS_ICON[status];
  return <Icon size={size} strokeWidth={1.7} className={cx('status-glyph', `is-${status}`, className)} aria-hidden />;
}

/** The status glyph with its meaning on hover and for screen readers. */
export function StatusGlyph({ status, size = 14, side = 'top' }: { status: DecisionStatus; size?: number; side?: 'top' | 'bottom' | 'left' | 'right' }) {
  return (
    <Tip label={statusTip(status)} side={side}>
      <span className="status-glyph-wrap" role="img" aria-label={DECISION_STATUS_LABEL[status]}>
        <StatusIcon status={status} size={size} />
      </span>
    </Tip>
  );
}
