import { useMemo, useRef, useState } from 'react';
import { ArrowUpRight, CircleCheck, ListChecks } from 'lucide-react';
import type { Diagram } from '../../shared/model.ts';
import { diagramLints, type DiagramLint } from '../../shared/diagram/lints.ts';
import { shapeLabel } from '../../shared/diagram/links.ts';
import { IconButton, useDismiss } from '../chrome/primitives.tsx';
import { plural } from '../lib/format.ts';
import { selectShapes, useStore } from '../state/store.ts';

const ISSUE: Record<DiagramLint['code'], string> = {
  overlap: 'Shapes overlap',
  'outside-group': 'Shape extends outside its group',
  'crosses-shape': 'Line touches another shape',
  'lines-overlap': 'Lines overlap',
  'label-overlap': 'Label covers another item',
  'text-overflow': 'Text needs a larger shape',
  'duplicate-connector': 'Duplicate connection',
  'empty-shape': 'Shape has no label or link',
  'too-many-shapes': 'Consider splitting this diagram into smaller views',
};

export function DiagramChecks({ diagram }: { diagram: Diagram }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useDismiss(panel, open, () => setOpen(false), trigger);
  return (
    <>
      <IconButton
        icon={ListChecks}
        label="Check diagram"
        buttonRef={trigger}
        aria-expanded={open}
        aria-haspopup="dialog"
        active={open}
        onClick={() => setOpen(!open)}
      />
      {open && (
        <div ref={panel} className="popover diagram-checks" role="dialog" aria-label="Diagram checks">
          <Results diagram={diagram} onClose={() => setOpen(false)} />
        </div>
      )}
    </>
  );
}

/** Only route for review while the panel is open. The same checks and ids are returned by MCP. */
function Results({ diagram, onClose }: { diagram: Diagram; onClose: () => void }) {
  const model = useStore((s) => s.model);
  const issues = useMemo(() => diagramLints(diagram, model), [diagram, model]);
  const names = new Map(diagram.shapes.map((s) => [s.id, shapeLabel(model, s).trim() || s.id]));
  for (const c of diagram.connectors) names.set(c.id, c.label || `${names.get(c.from)} → ${names.get(c.to)}`);

  if (!issues.length) {
    return (
      <p role="status" className="check-result">
        <CircleCheck size={16} aria-hidden />
        {diagram.shapes.length ? 'No layout issues found' : 'Add shapes to check the layout'}
      </p>
    );
  }
  return (
    <>
      <h3 className="section-label">{plural(issues.length, 'layout issue')}</h3>
      {issues.map(({ ids, code }, i) => (
        <button
          key={i}
          type="button"
          className="check-result"
          autoFocus={i === 0}
          onClick={() => {
            selectShapes(ids, { reveal: true });
            onClose();
          }}
        >
          <span>
            {ISSUE[code]}
            <span className="check-items">{ids.length ? ids.map((id) => names.get(id)).join(' · ') : plural(diagram.shapes.length, 'shape')}</span>
          </span>
          <ArrowUpRight size={14} aria-hidden />
        </button>
      ))}
    </>
  );
}
