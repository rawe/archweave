import { X } from 'lucide-react';
import { ALT, MOD } from '../lib/format.ts';
import { setOverlay } from '../state/store.ts';
import { PLAYBOOKS } from '../lib/playbooks.ts';
import { TERMS, VIEW_LIST } from '../../shared/labels.ts';
import { IconButton, Keys } from './primitives.tsx';
import { useModalKeys } from './useModalKeys.ts';

export const SHORTCUTS: { group: string; items: [string, string][] }[] = [
  {
    group: 'Anywhere',
    items: [
      [`${MOD} K`, 'Search and commands'],
      [VIEW_LIST.map((_, i) => i + 1).join(' '), VIEW_LIST.map((v) => v.name).join(', ')],
      [`${ALT} ← ${ALT} →`, 'Back and Forward through views and selections'],
      [`${MOD} Z`, 'Undo'],
      [`${MOD} E`, 'Export'],
      ['⇧ T', 'Toggle theme'],
      ['Esc', 'Close, deselect, then go up a level'],
      ['?', 'This sheet'],
    ],
  },
  {
    group: 'Canvas',
    items: [
      ['N', 'New element, or double-click empty canvas; Tab on to Question or Decision'],
      ['↵', 'Open the selected element'],
      [`${MOD} ↑`, 'Go up a level'],
      ['⌫', 'Delete the selection'],
      ['⇧ click', 'Add to the selection, or ⇧ drag a box'],
      ['+ −', 'Zoom in and out'],
      ['⇧ 1', 'Fit to screen'],
      ['⇧ 0', 'Zoom to 100%'],
    ],
  },
  {
    group: 'Requirements and Decisions',
    items: [['N', 'New requirement or question in the current list']],
  },
  {
    group: 'Flows',
    items: [
      ['→ J', 'Next step'],
      ['← K', 'Previous step'],
    ],
  },
  {
    group: 'Diagrams',
    items: [
      ['B G S T', 'Box, group, note, text: click to place'],
      ['N', 'New box, or double-click empty canvas'],
      ['↵', 'Edit the text, ⇧ ↵ for a new line'],
      ['← → ↑ ↓', 'Nudge, with ⇧ by a single unit'],
      [`${MOD} D`, 'Duplicate'],
      [`${MOD} C ${MOD} V`, 'Copy and paste, also into another diagram'],
      [`${MOD} A`, 'Select everything'],
      ['] [', 'Bring to front, send to back'],
    ],
  },
];

export function HelpSheet() {
  const close = () => setOverlay(null);
  useModalKeys(close);
  return (
    <div className="scrim" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="dialog help" role="dialog" aria-modal="true" aria-labelledby="help-title">
        <div className="help-head">
          <h2 id="help-title" className="dialog-title">
            Working in ArchWeave
          </h2>
          <IconButton icon={X} label="Close" keys="Esc" onClick={close} />
        </div>
        <div className="help-cols">
          <div className="help-prose">
            <section aria-labelledby="help-views">
              <h3 id="help-views" className="section-label">
                {TERMS.views}
              </h3>
              <p>
                Everything here is {TERMS.content}, kept in one {TERMS.model} that your coding agent shares. Each view shows one part
                of it:
              </p>
              <dl className="help-views">
                {VIEW_LIST.map((v) => (
                  <div key={v.key} className="help-view">
                    <dt>{v.name}</dt>
                    <dd>{v.summary}</dd>
                  </div>
                ))}
              </dl>
            </section>
            <p>
              Your coding agent sees the same model you do. Connect it over MCP from the activity button, then ask in plain words. For a
              whole job it follows a procedure; these are the things to ask it for:
            </p>
            <ul className="help-asks">
              {PLAYBOOKS.map((p) => (
                <li key={p.name}>
                  <span className="help-ask-title">{p.title}:</span> “{p.prompt}”
                </li>
              ))}
            </ul>
            <p>
              Select something before you ask about it. The agent can read your current selection and scope, so “why does this call that”
              or “split this in two” needs no further explanation. Copy prompt in the inspector gives you a ready sentence.
            </p>
            <p>
              Planned elements and notes are how you hand over work. Draw what should exist, leave a note for the agent, and it will build
              toward it and mark things built as the code catches up. Changes by the agent glow in saffron until you have looked at them.
            </p>
            <p>
              Requirements say what must hold across the project or on specific elements. Acceptance makes a requirement binding.
              Decisions explain the choices behind the design. You can ask the agent to accept a requirement or make a decision for you.
              Open questions and assumptions stay visible until settled. In Documents, type /requirements or /decisions to insert a list.
            </p>
            <p>
              Diagrams are drawings beside the model, made to explain one idea to people. A shape can stand for an element, flow or diagram
              and then shows its live name. Make this an element turns a drawn box into a planned element; Add from model starts a drawing
              from what is modeled. Use Check diagram beside the title to find overlaps. Select an issue to see it, then use From and To
              in the line inspector to steer a connection. The agent can check and adjust the same drawing.
            </p>
          </div>
          <div className="help-keys">
            {SHORTCUTS.map((g) => (
              <section key={g.group}>
                <h3 className="section-label">{g.group}</h3>
                <dl>
                  {g.items.map(([keys, what]) => (
                    <div key={keys} className="help-row">
                      <dt>
                        <Keys keys={keys} />
                      </dt>
                      <dd>{what}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
