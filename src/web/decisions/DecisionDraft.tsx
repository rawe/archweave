import { useRef, useState } from 'react';
import { Keys } from '../chrome/primitives.tsx';
import { DRAFT_LABEL, DRAFT_STATUS, type DraftKind } from './actions.ts';
import { StatusIcon } from './glyph.tsx';

/**
 * A new decision's title, typed in place: Enter records it, Esc or leaving it empty records nothing. Tab switches
 * between question and decision.
 */
export function DecisionDraft({ kind: initial, aboutName, onCreate, onDone }: { kind: DraftKind; aboutName?: string; onCreate: (title: string, kind: DraftKind) => void; onDone: () => void }) {
  const [kind, setKind] = useState(initial);
  const [title, setTitle] = useState('');
  const done = useRef(false);
  const finish = (create: boolean) => {
    if (done.current) return;
    done.current = true;
    if (create && title.trim()) onCreate(title.trim(), kind);
    onDone();
  };
  return (
    <div className="dec-draft">
      <StatusIcon status={DRAFT_STATUS[kind]} size={15} />
      <input
        className="dec-draft-input"
        autoFocus
        value={title}
        maxLength={200}
        placeholder={kind === 'question' ? 'What needs deciding?' : 'What was decided?'}
        aria-label={`New ${DRAFT_LABEL[kind].toLowerCase()}${aboutName ? ` about ${aboutName}` : ''}`}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={() => finish(true)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') {
            e.preventDefault();
            finish(true);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            finish(false);
          } else if (e.key === 'Tab') {
            e.preventDefault();
            setKind((k) => (k === 'question' ? 'decision' : 'question'));
          }
        }}
      />
      <span className="dec-draft-hint">
        {DRAFT_LABEL[kind]}
        {aboutName && <> · about {aboutName}</>}
        <Keys keys="Tab" />
      </span>
    </div>
  );
}
