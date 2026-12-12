import { CircleCheck, CircleDashed, Target } from 'lucide-react';
import type { RequirementStatus } from '../../shared/model.ts';
import { REQUIREMENT_STATUS_LABEL, REQUIREMENT_STATUS_MEANING } from '../../shared/requirements.ts';
import { Tip } from '../chrome/primitives.tsx';

export const RequirementIcon = Target;

export function RequirementStatusIcon({ status, size = 14 }: { status: RequirementStatus; size?: number }) {
  const Icon = status === 'accepted' ? CircleCheck : CircleDashed;
  return <Icon size={size} className="status-glyph" strokeWidth={1.7} aria-hidden />;
}

export function RequirementGlyph({ status, size }: { status: RequirementStatus; size?: number }) {
  return (
    <Tip label={`${REQUIREMENT_STATUS_LABEL[status]}. ${REQUIREMENT_STATUS_MEANING[status]}`}>
      <span className="status-glyph-wrap" role="img" aria-label={REQUIREMENT_STATUS_LABEL[status]}>
        <RequirementStatusIcon status={status} size={size} />
      </span>
    </Tip>
  );
}
