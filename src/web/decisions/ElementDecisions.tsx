import { useRef, useState } from 'react';
import { ArrowUpRight, ChevronDown, Plus } from 'lucide-react';
import { decisionsWithin, HISTORY } from '../../shared/decisions.ts';
import type { Element } from '../../shared/model.ts';
import { Menu } from '../chrome/primitives.tsx';
import { Section } from '../inspector/fields.tsx';
import { cx } from '../lib/dom.ts';
import { plural } from '../lib/format.ts';
import { openDecision, openDecisionsAbout, useStore } from '../state/store.ts';
import { createDecision, type DraftKind } from './actions.ts';
import { DecisionDraft } from './DecisionDraft.tsx';
import { STATUS_ICON, StatusGlyph } from './glyph.tsx';

/**
 * The element inspector's Decisions: what is asked, assumed and decided about this element (history left out),
 * a way to all those about the elements inside it, and Add.
 */
export function ElementDecisions({ el }: { el: Element }) {
  const model = useStore((s) => s.model);
  const unseen = useStore((s) => s.unseen);
  const [draft, setDraft] = useState<DraftKind | null>(null);
  const [menu, setMenu] = useState(false);
  const addRef = useRef<HTMLButtonElement>(null);
  const applies = (status: string) => !(HISTORY as readonly string[]).includes(status);
  const own = model.decisions.filter((d) => d.about.includes(el.id) && applies(d.status));
  const inside = decisionsWithin(model, el.id).filter((d) => !d.about.includes(el.id) && applies(d.status)).length;
  return (
    <Section
      label="Decisions"
      className="dec-section"
      action={
        <button ref={addRef} type="button" className="section-action" aria-haspopup="menu" onClick={() => setMenu(true)}>
          <Plus size={13} strokeWidth={1.8} aria-hidden />
          Add
          <ChevronDown size={12} strokeWidth={1.7} aria-hidden />
        </button>
      }
    >
      {own.length > 0 && (
        <ul className="rel-list">
          {own.map((d) => (
            <li key={d.id} className="rel-row-wrap">
              <div className="rel-row dec-insp-row">
                <StatusGlyph status={d.status} size={13} side="left" />
                <button type="button" className="rel-text dec-insp-title" onClick={() => openDecision(d.id)}>
                  <span className="rel-name">{d.title}</span>
                </button>
                {unseen[`decision:${d.id}`] && <span className="dot-agent" aria-label="Changed by the agent" />}
              </div>
            </li>
          ))}
        </ul>
      )}
      {draft && <DecisionDraft kind={draft} onCreate={(title, kind) => createDecision({ title, kind, about: el.id })} onDone={() => setDraft(null)} />}
      {inside > 0 && (
        <button type="button" className={cx('fold', 'dec-inside')} onClick={() => openDecisionsAbout(el.id)}>
          {own.length ? `${inside} more inside` : `${plural(inside, 'decision')} inside`}
          <ArrowUpRight size={12} strokeWidth={1.8} aria-hidden />
        </button>
      )}
      {menu && (
        <Menu
          anchor={addRef}
          align="end"
          onClose={() => setMenu(false)}
          items={[
            { label: 'Question', icon: STATUS_ICON.open, onSelect: () => setDraft('question') },
            { label: 'Decision', icon: STATUS_ICON.decided, onSelect: () => setDraft('decision') },
          ]}
        />
      )}
    </Section>
  );
}
