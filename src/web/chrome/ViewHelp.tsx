// The open view's own help: its sentence from `VIEWS`, how to work in it, the element kinds on the map, and its shortcuts.
// Opened only by a click on the info button in the active tab; the global help sheet stays one link away.
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import type { ViewKey } from '../../shared/model.ts';
import { KIND_LABEL, KIND_MEANING, VIEWS } from '../../shared/labels.ts';
import { KindIcon, MAP_KINDS } from '../lib/kinds.tsx';
import { setOverlay, useStore } from '../state/store.ts';
import { IconButton, Keys, useDismiss } from './primitives.tsx';
import { SHORTCUTS } from './HelpSheet.tsx';

/** What each view offers beyond its one sentence. */
const HOW: Record<ViewKey, string[]> = {
  map: [
    'Double-click empty canvas or press N to add an element.',
    'Open an element to see what is inside it; Esc or ⌘ ↑ goes up a level.',
    'Drag from an element’s edge to another to relate them.',
  ],
  requirements: [
    'A requirement applies to the whole project or to specific elements.',
    'Accept it to make it binding; link the decisions that explain how to meet it.',
    'Filter by status, or narrow the list to one element.',
  ],
  decisions: [
    'Start with a question; settle it with a decision, or record an assumption.',
    'Attach each one to the elements it concerns.',
    'Open questions and assumptions stay visible until settled.',
  ],
  schemas: [
    'Each schema is an element of kind Schema and lives on the map too.',
    'Fields can reference other schemas; open one to see them as a graph.',
    'Relations and flow steps can say which schemas they carry.',
  ],
  flows: [
    'A flow is a sequence of steps between elements.',
    'Step through with → and ←, or J and K.',
    'A step can name the schemas it carries.',
  ],
  diagrams: [
    'Drawings made to explain one idea to people, beside the model.',
    'A shape can stand for an element, flow or diagram and shows its live name.',
    'Make this an element turns a drawn box into a planned element.',
  ],
  docs: [
    'Pages about the architecture, written in Markdown.',
    'Type / to insert a live view: a map, a flow, a list of requirements or decisions.',
    'Embeds update when the model changes.',
  ],
};

const SHORTCUT_GROUP: Partial<Record<ViewKey, string>> = {
  map: 'Canvas',
  requirements: 'Requirements and Decisions',
  decisions: 'Requirements and Decisions',
  flows: 'Flows',
  diagrams: 'Diagrams',
};

export function ViewHelpPopover({ anchor, onClose }: { anchor: RefObject<HTMLElement | null>; onClose: () => void }) {
  const view = useStore((s) => s.view);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; maxHeight: number } | null>(null);
  useDismiss(ref, true, onClose, anchor);
  useLayoutEffect(() => {
    const r = anchor.current?.getBoundingClientRect();
    const w = 380;
    // Below its tab, wherever the tabs sit, and never past the bottom of the window.
    if (r) setPos({ top: r.bottom + 8, left: Math.max(12, Math.min(window.innerWidth - w - 12, r.left + r.width / 2 - w / 2)), maxHeight: window.innerHeight - r.bottom - 20 });
  }, [anchor, view]);
  const { name, summary } = VIEWS[view];
  const keys = SHORTCUTS.find((g) => g.group === SHORTCUT_GROUP[view])?.items ?? [];

  return createPortal(
    <div ref={ref} className="popover view-help" role="dialog" aria-label={`About ${name}`} style={pos ?? { top: -9999, left: 0 }}>
      <div className="view-help-head">
        <h2 className="view-help-title">{name}</h2>
        <IconButton icon={X} label="Close" keys="Esc" size={15} onClick={onClose} />
      </div>
      <p className="view-help-summary">{summary}</p>
      <section>
        <h3 className="section-label">How it works</h3>
        <ul className="view-help-list">
          {HOW[view].map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </section>
      {view === 'map' && (
        <section>
          <h3 className="section-label">Element kinds</h3>
          <ul className="view-help-kinds">
            {MAP_KINDS.map((k) => (
              <li key={k}>
                <KindIcon kind={k} size={15} />
                <strong>{KIND_LABEL[k]}</strong>
                <span>{KIND_MEANING[k]}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {keys.length > 0 && (
        <section>
          <h3 className="section-label">Shortcuts</h3>
          <dl className="view-help-keys">
            {keys.slice(0, 5).map(([k, what]) => (
              <div key={k} className="help-row">
                <dt>
                  <Keys keys={k} />
                </dt>
                <dd>{what}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      <button
        type="button"
        className="view-help-more"
        onClick={() => {
          onClose();
          setOverlay('help');
        }}
      >
        All shortcuts and help <Keys keys="?" />
      </button>
    </div>,
    document.body,
  );
}
