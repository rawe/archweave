import { useRef } from 'react';
import { createRequirement } from './actions.ts';
import { RequirementIcon } from './glyph.tsx';

/** An inline draft in either the list or an element inspector. A blank draft and Escape make no change. */
export function RequirementDraft({ about, onDone, onCreate }: { about?: string; onDone: () => void; onCreate?: (id: string) => void }) {
  const done = useRef(false);
  const finish = (text: string) => {
    if (done.current) return;
    done.current = true;
    const title = text.trim();
    if (title) {
      const id = createRequirement({ title, about });
      onCreate?.(id);
    }
    onDone();
  };
  return (
    <div className="dec-draft">
      <RequirementIcon size={15} strokeWidth={1.7} aria-hidden />
      <input
        className="dec-draft-input"
        autoFocus
        maxLength={200}
        placeholder="What must be true?"
        aria-label="New requirement"
        onBlur={(e) => finish(e.currentTarget.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.nativeEvent.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
          e.preventDefault();
          finish(e.key === 'Enter' ? e.currentTarget.value : '');
        }}
      />
    </div>
  );
}
