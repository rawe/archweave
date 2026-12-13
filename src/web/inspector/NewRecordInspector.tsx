import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createDecision, DRAFT_STATUS } from '../decisions/actions.ts';
import { StatusIcon } from '../decisions/glyph.tsx';
import { createRequirement } from '../requirements/actions.ts';
import { RequirementIcon } from '../requirements/glyph.tsx';
import { Keys } from '../chrome/primitives.tsx';
import { endNewRecord, getState, selectDecision, selectRequirement, setState, type NewRecord } from '../state/store.ts';
import type { ModelIndex } from '../state/selectors.ts';

const WORDING: Record<NewRecord['kind'], { label: string; placeholder: string }> = {
  requirement: { label: 'New requirement', placeholder: 'What must be true?' },
  question: { label: 'New question', placeholder: 'What needs deciding?' },
  decision: { label: 'New decision', placeholder: 'What was decided?' },
};

/**
 * The inspector of a requirement, question or decision that does not exist yet: it asks for the title. Enter creates
 * the record and opens its text for writing; Esc, or leaving the title empty, creates nothing.
 */
export function NewRecordInspector({ record, index }: { record: NewRecord; index: ModelIndex }) {
  const [title, setTitle] = useState('');
  const done = useRef(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const wording = WORDING[record.kind];
  const about = record.about ? index.byId.get(record.about)?.name : undefined;

  useEffect(() => input.current?.focus(), []);
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [title]);

  const finish = (create: boolean) => {
    if (done.current) return;
    done.current = true;
    const text = title.trim();
    if (!create || !text) return endNewRecord();
    if (record.kind === 'requirement') {
      const id = createRequirement({ title: text, about: record.about });
      setState({ textFocusFor: id });
      selectRequirement(id);
    } else {
      const id = createDecision({ title: text, kind: record.kind, about: record.about });
      setState({ textFocusFor: id });
      selectDecision(id);
    }
  };

  return (
    <div className="inspector-body">
      <header className="insp-head">
        <div className="insp-title-row is-top">
          <span className="insp-kind dec-insp-glyph">
            {record.kind === 'requirement' ? <RequirementIcon size={17} strokeWidth={1.7} aria-hidden /> : <StatusIcon status={DRAFT_STATUS[record.kind]} size={17} />}
          </span>
          <textarea
            ref={input}
            className="inline-text is-multiline insp-name"
            rows={1}
            maxLength={200}
            value={title}
            placeholder={wording.placeholder}
            aria-label={about ? `${wording.label} about ${about}` : wording.label}
            onChange={(e) => setTitle(e.target.value.replace(/\n/g, ' '))}
            onBlur={() => finish(true)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Enter') {
                e.preventDefault();
                finish(true);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                finish(false);
              }
            }}
          />
        </div>
      </header>
      <p className="new-record-hint">
        {about ? <>About {about}. </> : null}
        <Keys keys="↵" /> creates it, then you write the text. <Keys keys="Esc" /> discards it.
      </p>
    </div>
  );
}

/** True once for the record just created from a new title: its inspector opens the text for writing. */
export function useTextFocus(id: string): boolean {
  const [focus] = useState(() => getState().textFocusFor === id);
  useEffect(() => {
    if (focus) setState({ textFocusFor: undefined });
  }, [focus]);
  return focus;
}
