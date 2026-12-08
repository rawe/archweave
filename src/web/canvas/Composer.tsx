import { useEffect, useRef, useState } from 'react';
import type { ElementKind } from '../../shared/model.ts';
import { KindIcon, KIND_LABEL } from '../lib/kinds.tsx';
import { Keys } from '../chrome/primitives.tsx';
import { DRAFT_LABEL, DRAFT_STATUS, type DraftKind } from '../decisions/actions.ts';
import { StatusIcon } from '../decisions/glyph.tsx';

/** What the composer creates: an element of a kind, or a question or decision about the target. */
export type ComposerKind = ElementKind | DraftKind;

const isDraft = (kind: ComposerKind): kind is DraftKind => kind === 'question' || kind === 'decision';

/** Inline "name it, pick a kind, Enter" creator that appears where the pointer is. */
export function Composer<K extends ComposerKind>({
  at,
  kinds,
  defaultKind,
  onCreate,
  onCancel,
  placeholder = 'Name',
  target,
}: {
  at: { x: number; y: number };
  kinds: K[];
  defaultKind: K;
  onCreate: (name: string, kind: K) => void;
  onCancel: () => void;
  placeholder?: string;
  /** The name of the element a question or decision would be about; none for the whole project. */
  target?: string;
}) {
  const [name, setName] = useState('');
  const [kindIndex, setKindIndex] = useState(Math.max(0, kinds.indexOf(defaultKind)));
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const kind = kinds[kindIndex]!;
  const shown: ComposerKind = kind;
  const draft = isDraft(shown);
  const label = isDraft(shown) ? DRAFT_LABEL[shown] : KIND_LABEL[shown];

  useEffect(() => input.current?.focus(), []);

  const finish = (create: boolean) => {
    if (done.current) return;
    done.current = true;
    if (create && name.trim()) onCreate(name.trim(), kind);
    else onCancel();
  };

  return (
    <div className="composer" style={{ left: at.x, top: at.y }} onPointerDown={(e) => e.stopPropagation()}>
      <button
        type="button"
        className="composer-kind"
        tabIndex={-1}
        onPointerDown={(e) => e.preventDefault()}
        onClick={() => setKindIndex((i) => (i + 1) % kinds.length)}
        title="Change kind (Tab)"
      >
        {isDraft(shown) ? <StatusIcon status={DRAFT_STATUS[shown]} size={15} /> : <KindIcon kind={shown} size={15} />}
      </button>
      <input
        ref={input}
        value={name}
        maxLength={draft ? 200 : undefined}
        placeholder={draft ? (shown === 'question' ? 'What needs deciding?' : 'What was decided?') : placeholder}
        aria-label={draft ? `New ${label.toLowerCase()}${target ? ` about ${target}` : ''}` : `New ${label.toLowerCase()} name`}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => finish(true)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Tab') {
            e.preventDefault();
            setKindIndex((i) => (i + (e.shiftKey ? kinds.length - 1 : 1)) % kinds.length);
          } else if (e.key === 'Enter') {
            e.preventDefault();
            finish(true);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            finish(false);
          }
        }}
      />
      <span className="composer-hint">
        {label}
        {draft && <> · {target ? `about ${target}` : 'general'}</>}
        <Keys keys="Tab" />
      </span>
    </div>
  );
}
