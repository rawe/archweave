import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ElementKind } from '../../shared/model.ts';
import { KIND_MEANING } from '../../shared/labels.ts';
import { KindIcon, KIND_LABEL } from '../lib/kinds.tsx';
import { Keys } from '../chrome/primitives.tsx';
import { cx } from '../lib/dom.ts';

/** Inline "name it, pick a kind, Enter" creator of an element that appears where the pointer is. */
export function Composer<K extends ElementKind>({
  at,
  kinds,
  defaultKind,
  onCreate,
  onCancel,
  placeholder = 'Name',
}: {
  at: { x: number; y: number };
  kinds: K[];
  defaultKind: K;
  onCreate: (name: string, kind: K) => void;
  onCancel: () => void;
  placeholder?: string;
}) {
  const [name, setName] = useState('');
  const [kindIndex, setKindIndex] = useState(Math.max(0, kinds.indexOf(defaultKind)));
  const [up, setUp] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const kind = kinds[kindIndex]!;
  const label = KIND_LABEL[kind];
  const choosing = kinds.length > 1;

  useEffect(() => input.current?.focus(), []);

  // With several kinds the grid opens below the name, or above it when it would leave the visible
  // area, which on a touch screen shrinks once the keyboard is up.
  useLayoutEffect(() => {
    const el = box.current;
    if (!choosing || !el) return;
    const place = () => {
      const r = el.getBoundingClientRect();
      const row = el.firstElementChild!.getBoundingClientRect();
      const visible = window.visualViewport?.height ?? window.innerHeight;
      setUp(row.top + r.height > visible - 8);
    };
    place();
    window.visualViewport?.addEventListener('resize', place);
    return () => window.visualViewport?.removeEventListener('resize', place);
  }, [choosing]);

  const step = (by: number) => setKindIndex((i) => (i + by + kinds.length) % kinds.length);

  const finish = (create: boolean) => {
    if (done.current) return;
    done.current = true;
    if (create && name.trim()) onCreate(name.trim(), kind);
    else onCancel();
  };

  return (
    <div
      ref={box}
      className={cx('composer', choosing && 'has-kinds', up && 'is-up')}
      style={{ left: at.x, top: at.y }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="composer-row">
        <button
          type="button"
          className="composer-kind"
          tabIndex={-1}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => step(1)}
          title="Change kind (Tab)"
        >
          <KindIcon kind={kind} size={15} />
        </button>
        <input
          ref={input}
          value={name}
          placeholder={placeholder}
          aria-label={`New ${label.toLowerCase()} name`}
          onChange={(e) => setName(e.target.value)}
          onBlur={(e) => {
            if (!box.current?.contains(e.relatedTarget)) finish(true);
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Tab') {
              e.preventDefault();
              step(e.shiftKey ? -1 : 1);
            } else if (choosing && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
              e.preventDefault();
              step(e.key === 'ArrowDown' ? 1 : -1);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              finish(true);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              finish(false);
            }
          }}
        />
        {!choosing && (
          <span className="composer-hint">
            {label}
            <Keys keys="Tab" />
          </span>
        )}
      </div>
      {choosing && (
        <div className="composer-kinds">
          <div className="composer-grid" role="radiogroup" aria-label="Kind">
            {kinds.map((k, i) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={i === kindIndex}
                className={cx('composer-tile', i === kindIndex && 'is-active')}
                tabIndex={-1}
                // Keep the focus, and on touch the keyboard, in the name field.
                onPointerDown={(e) => e.preventDefault()}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setKindIndex(i);
                  input.current?.focus();
                }}
              >
                <KindIcon kind={k} size={18} />
                <span>{KIND_LABEL[k]}</span>
              </button>
            ))}
          </div>
          <p className="composer-meaning">{KIND_MEANING[kind]}</p>
        </div>
      )}
    </div>
  );
}
