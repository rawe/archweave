import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CircleQuestionMark, Download, FileCheck, FileCode, FileText, LayoutGrid, Maximize, Moon, Plus, Rows3, Undo2, Workflow, Network, Braces, Text, Shapes, PenTool } from 'lucide-react';
import { fuzzyScore } from '../lib/fuzzy.ts';
import { cx } from '../lib/dom.ts';
import { MOD } from '../lib/format.ts';
import { KindIcon } from '../lib/kinds.tsx';
import { sendCanvasCommand } from '../lib/commands.ts';
import { toggleTheme } from '../lib/theme.ts';
import { checkLinks } from '../state/codeLinks.ts';
import {
  getState,
  navigateToElement,
  openCode,
  openDecision,
  openRequirement,
  openDiagram,
  openFlow,
  setOverlay,
  setView,
  toast,
  toggleDecisionMarks,
  toggleRequirementMarks,
  toggleNamesOnly,
  undo,
  useStore,
} from '../state/store.ts';
import { startNewRequirement } from '../requirements/actions.ts';
import { RequirementIcon, RequirementGlyph } from '../requirements/glyph.tsx';
import { DECISION_STATUS_LABEL } from '../../shared/decisions.ts';
import { VIEWS } from '../../shared/labels.ts';
import { startNewDecision } from '../decisions/actions.ts';
import { DecisionIcon, StatusIcon } from '../decisions/glyph.tsx';
import { askNewDiagram, drawAsDiagram } from '../diagrams/actions.ts';
import { scopePath, useIndex } from '../state/selectors.ts';
import { Keys } from './primitives.tsx';

interface Entry {
  id: string;
  label: string;
  detail?: string;
  hint?: string;
  keys?: string;
  icon: ReactNode;
  group: 'Elements' | 'Data Structures' | 'Requirements' | 'Decisions' | 'Flows' | 'Diagrams' | 'Files' | 'Commands';
  mono?: boolean;
  run: () => void;
}

const ICON = { size: 15, strokeWidth: 1.6 } as const;
const NONE: string[] = [];

export function Palette() {
  const index = useIndex();
  const model = useStore((s) => s.model);
  const view = useStore((s) => s.view);
  const mapSelection = useStore((s) => (s.view === 'map' ? s.selection.elementIds : NONE));
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const list = useRef<HTMLUListElement>(null);

  const entries = useMemo<Entry[]>(() => {
    const out: Entry[] = [];
    for (const el of model.elements) {
      const path = scopePath(el, index);
      out.push({
        id: `el:${el.id}`,
        label: el.name,
        detail: path || undefined,
        hint: el.kind === 'data' ? 'data' : el.kind,
        icon: <KindIcon kind={el.kind} size={15} />,
        group: el.kind === 'data' ? 'Data Structures' : 'Elements',
        run: () => navigateToElement(el.id),
      });
    }
    for (const r of model.requirements)
      out.push({
        id: `requirement:${r.id}`,
        label: r.title,
        detail: r.about.map((id) => index.byId.get(id)?.name ?? id).join(', ') || 'Project-wide',
        hint: r.status,
        icon: <RequirementGlyph status={r.status} size={15} />,
        group: 'Requirements',
        run: () => openRequirement(r.id),
      });
    for (const d of model.decisions)
      out.push({
        id: `decision:${d.id}`,
        label: d.title,
        detail: d.about.map((id) => index.byId.get(id)?.name ?? id).join(', ') || undefined,
        hint: DECISION_STATUS_LABEL[d.status].toLowerCase(),
        icon: <StatusIcon status={d.status} size={15} />,
        group: 'Decisions',
        run: () => openDecision(d.id),
      });
    for (const f of model.flows)
      out.push({ id: `flow:${f.id}`, label: f.name, detail: f.summary || undefined, hint: 'flow', icon: <Workflow {...ICON} />, group: 'Flows', run: () => openFlow(f.id) });
    for (const d of model.diagrams)
      out.push({ id: `diagram:${d.id}`, label: d.name, detail: d.summary || undefined, hint: 'diagram', icon: <Shapes {...ICON} />, group: 'Diagrams', run: () => openDiagram(d.id) });
    const files = new Map<string, { owner: string; line?: number; ownerId: string }>();
    for (const el of model.elements) for (const r of el.codeRefs) if (!files.has(r.path)) files.set(r.path, { owner: el.name, line: r.startLine, ownerId: el.id });
    for (const r of model.relations) for (const c of r.codeRefs) if (!files.has(c.path)) files.set(c.path, { owner: 'a relation', line: c.startLine, ownerId: r.id });
    for (const [path, info] of files)
      out.push({
        id: `file:${path}`,
        label: path,
        detail: `linked from ${info.owner}`,
        icon: <FileCode {...ICON} />,
        group: 'Files',
        mono: true,
        run: () => openCode({ path, startLine: info.line, ownerId: info.ownerId }),
      });
    const cmd = (id: string, label: string, icon: ReactNode, run: () => void, keys?: string): Entry => ({ id: `cmd:${id}`, label, icon, run, keys, group: 'Commands' });
    out.push(
      cmd('map', `Go to ${VIEWS.map.name}`, <Network {...ICON} />, () => setView('map'), '1'),
      cmd('requirements', `Go to ${VIEWS.requirements.name}`, <RequirementIcon {...ICON} />, () => setView('requirements'), '2'),
      cmd('decisions', `Go to ${VIEWS.decisions.name}`, <DecisionIcon {...ICON} />, () => setView('decisions'), '3'),
      cmd('data-structures', `Go to ${VIEWS['data-structures'].name}`, <Braces {...ICON} />, () => setView('data-structures'), '4'),
      cmd('flows', `Go to ${VIEWS.flows.name}`, <Rows3 {...ICON} />, () => setView('flows'), '5'),
      cmd('diagrams', `Go to ${VIEWS.diagrams.name}`, <Shapes {...ICON} />, () => setView('diagrams'), '6'),
      cmd('documents', `Go to ${VIEWS.documents.name}`, <FileText {...ICON} />, () => setView('documents'), '7'),
      ...(view === 'diagrams' || view === 'documents' || view === 'decisions' || view === 'requirements' ? [] : [cmd('new', view === 'data-structures' ? 'New data structure' : 'New element', <Plus {...ICON} />, () => setTimeout(() => sendCanvasCommand('compose'), 30), 'N')]),
      cmd('new-requirement', 'New requirement', <RequirementIcon {...ICON} />, startNewRequirement),
      cmd('new-question', 'New question', <StatusIcon status="open" size={15} />, () => startNewDecision('question')),
      cmd('new-decision', 'New decision', <StatusIcon status="decided" size={15} />, () => startNewDecision('decision')),
      cmd('new-diagram', 'New diagram', <Plus {...ICON} />, () => {
        setView('diagrams');
        setTimeout(askNewDiagram, 30);
      }),
      ...(view === 'diagrams' && getState().diagramId ? [cmd('new-box', 'New box', <Plus {...ICON} />, () => setTimeout(() => sendCanvasCommand('compose'), 30), 'N')] : []),
      ...(mapSelection.length
        ? [cmd('draw', `Draw as diagram${mapSelection.length > 1 ? ` (${mapSelection.length} elements)` : ''}`, <PenTool {...ICON} />, () => drawAsDiagram(mapSelection))]
        : []),
      cmd('tidy', 'Tidy layout', <LayoutGrid {...ICON} />, () => sendCanvasCommand('tidy')),
      cmd('names-only', useStore.getState().namesOnly ? 'Show summaries on nodes' : 'Names only on nodes', <Text {...ICON} />, toggleNamesOnly),
      cmd('requirement-marks', useStore.getState().requirementMarks ? 'Hide requirements on canvas' : 'Show requirements on canvas', <RequirementIcon {...ICON} />, toggleRequirementMarks),
      cmd('decision-marks', useStore.getState().decisionMarks ? 'Hide decisions on canvas' : 'Show decisions on canvas', <DecisionIcon {...ICON} />, toggleDecisionMarks),
      cmd('fit', 'Fit to screen', <Maximize {...ICON} />, () => sendCanvasCommand('fit'), '⇧ 1'),
      cmd('check-links', 'Check code links', <FileCheck {...ICON} />, () =>
        void checkLinks().then((stale) => (stale.length ? setOverlay('activity') : toast({ tone: 'info', text: 'Every code link matches the code' }))),
      ),
      cmd('export', 'Export…', <Download {...ICON} />, () => setOverlay('export'), `${MOD} E`),
      cmd('theme', 'Toggle theme', <Moon {...ICON} />, toggleTheme, '⇧ T'),
      cmd('undo', 'Undo last change', <Undo2 {...ICON} />, () => void undo(), `${MOD} Z`),
      cmd('help', 'Shortcuts and help', <CircleQuestionMark {...ICON} />, () => setOverlay('help'), '?'),
    );
    return out;
  }, [model, index, view, mapSelection]);

  const results = useMemo(() => {
    const q = query.trim();
    if (!q) {
      const { scopeId } = getState();
      const here = entries.filter((e) => e.group === 'Elements' && model.elements.find((el) => `el:${el.id}` === e.id)?.parentId === scopeId).slice(0, 8);
      const flows = entries.filter((e) => e.group === 'Flows').slice(0, 3);
      const diagrams = entries.filter((e) => e.group === 'Diagrams').slice(0, 3);
      return [...here, ...flows, ...diagrams, ...entries.filter((e) => e.group === 'Commands')];
    }
    const weight: Record<Entry['group'], number> = { Elements: 30, 'Data Structures': 28, Requirements: 27, Decisions: 27, Flows: 26, Diagrams: 24, Commands: 10, Files: 0 };
    return entries
      .map((e) => ({ e, score: Math.max(fuzzyScore(q, e.label), fuzzyScore(q, `${e.detail ?? ''} ${e.label}`) - 40) }))
      .filter((x) => x.score >= 0)
      .sort((a, b) => b.score + weight[b.e.group] - (a.score + weight[a.e.group]))
      .slice(0, 40)
      .map((x) => x.e);
  }, [entries, query, model.elements]);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    list.current?.querySelector('.palette-item.is-active')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const run = (entry?: Entry) => {
    if (!entry) return;
    setOverlay(null);
    entry.run();
  };

  return (
    <div className="scrim scrim-top" onPointerDown={(e) => e.target === e.currentTarget && setOverlay(null)}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Search and commands">
        <input
          className="palette-input"
          autoFocus
          value={query}
          placeholder="Search elements, data, requirements, decisions, flows, diagrams, files, commands"
          role="combobox"
          aria-expanded
          aria-controls="palette-list"
          aria-activedescendant={results[active] ? `pal-${active}` : undefined}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((a) => Math.min(results.length - 1, a + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              run(results[active]);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              setOverlay(null);
            }
          }}
        />
        <ul className="palette-list" id="palette-list" role="listbox" ref={list}>
          {results.map((r, i) => {
            const groupStart = i === 0 || results[i - 1]!.group !== r.group;
            return (
              <li key={r.id} role="presentation">
                {groupStart && !query.trim() && <div className="palette-group">{r.group === 'Elements' ? 'Here' : r.group}</div>}
                <button
                  id={`pal-${i}`}
                  type="button"
                  role="option"
                  aria-selected={i === active}
                  className={cx('palette-item', i === active && 'is-active')}
                  onPointerMove={() => i !== active && setActive(i)}
                  onClick={() => run(r)}
                >
                  <span className="palette-icon">{r.icon}</span>
                  <span className={cx('palette-label', r.mono && 'mono')}>{r.label}</span>
                  {r.detail && <span className="palette-detail">{r.detail}</span>}
                  {r.keys ? <Keys keys={r.keys} /> : r.hint && query.trim() ? <span className="palette-hint">{r.hint}</span> : null}
                </button>
              </li>
            );
          })}
          {!results.length && <li className="palette-empty">Nothing matches “{query}”.</li>}
        </ul>
      </div>
    </div>
  );
}
