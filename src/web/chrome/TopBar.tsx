import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ChevronRight, CircleQuestionMark, Download, Moon, Search, Sun } from 'lucide-react';
import { PERSPECTIVES, type Perspective } from '../../shared/model.ts';
import { ancestorsOf, indexById } from '../../shared/projection.ts';
import { renameModel } from '../state/actions.ts';
import { enterScope, goBack, goForward, openDiagram, openDoc, openFlow, selectDecision, selectRequirement, setOverlay, setPerspective, useStore } from '../state/store.ts';
import { cx } from '../lib/dom.ts';
import { ALT, MOD } from '../lib/format.ts';
import { toggleTheme, useTheme } from '../lib/theme.ts';
import { IconButton, Tip } from './primitives.tsx';
import { ActivityPopover, PresenceButton } from './Activity.tsx';

export function Mark() {
  return (
    <svg className="mark" viewBox="0 0 32 32" width="22" height="22" aria-hidden>
      <path d="M6 11.5C11.5 11.5 12.5 20.5 18 20.5S24.5 11.5 26 11.5" fill="none" stroke="var(--human)" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M6 20.5C11.5 20.5 12.5 11.5 18 11.5S24.5 20.5 26 20.5" fill="none" stroke="var(--agent)" strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  );
}

const LABELS: Record<Perspective, string> = {
  structure: 'Structure',
  requirements: 'Requirements',
  decisions: 'Decisions',
  data: 'Data',
  flows: 'Flows',
  diagrams: 'Diagrams',
  docs: 'Docs',
};

export function TopBar() {
  const theme = useTheme();
  const overlay = useStore((s) => s.overlay);
  const presenceRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <div className="top-bar">
        <div className="chrome chrome-left">
          <BackForward />
          <Breadcrumb />
        </div>
        <div className="chrome chrome-center">
          <PerspectiveSwitch />
        </div>
        <div className="chrome chrome-right">
          <IconButton icon={Search} label="Search and commands" keys={`${MOD} K`} onClick={() => setOverlay('palette')} />
          <PresenceButton buttonRef={presenceRef} />
          <IconButton icon={Download} label="Export" keys={`${MOD} E`} onClick={() => setOverlay('export')} />
          <IconButton
            icon={theme === 'dark' ? Sun : Moon}
            label={theme === 'dark' ? 'Light theme' : 'Dark theme'}
            keys="⇧ T"
            onClick={toggleTheme}
          />
          <IconButton icon={CircleQuestionMark} label="Shortcuts and help" keys="?" onClick={() => setOverlay('help')} />
        </div>
      </div>
      {overlay === 'activity' && <ActivityPopover anchor={presenceRef} />}
    </>
  );
}

/** The app's own Back and Forward: views and selections the human moved through, never undo. */
function BackForward() {
  const canBack = useStore((s) => s.navIndex > 0);
  const canForward = useStore((s) => s.navIndex < s.navMax);
  return (
    <div className="chrome-group nav-arrows">
      <IconButton icon={ArrowLeft} label="Back" keys={`${ALT} ←`} disabled={!canBack} onClick={goBack} />
      <IconButton icon={ArrowRight} label="Forward" keys={`${ALT} →`} disabled={!canForward} onClick={goForward} />
    </div>
  );
}

function PerspectiveSwitch() {
  const perspective = useStore((s) => s.perspective);
  const tabs = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const bar = tabs.current;
    if (bar && bar.scrollWidth > bar.clientWidth) bar.querySelector('[aria-selected="true"]')?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }, [perspective]);
  return (
    <div ref={tabs} className="segmented" role="tablist" aria-label="Perspective">
      {PERSPECTIVES.map((id, i) => (
        <Tip key={id} label={`${LABELS[id]} perspective`} keys={String(i + 1)}>
          <button
            type="button"
            role="tab"
            aria-selected={perspective === id}
            className={cx('segment', perspective === id && 'is-active')}
            onClick={() => setPerspective(id)}
          >
            {LABELS[id]}
          </button>
        </Tip>
      ))}
    </div>
  );
}

function Breadcrumb() {
  const model = useStore((s) => s.model);
  const perspective = useStore((s) => s.perspective);
  const scopeId = useStore((s) => s.scopeId);
  const flowId = useStore((s) => s.flowId);
  const diagramId = useStore((s) => s.diagramId);
  const docTitle = useStore((s) => (s.perspective === 'docs' && s.docId ? (s.docTitle ?? s.docId) : undefined));
  const repo = useStore((s) => s.repo);
  const [editing, setEditing] = useState(false);
  const byId = indexById(model.elements);
  const scope = scopeId ? byId.get(scopeId) : undefined;
  const crumbs = perspective === 'structure' && scope ? [...ancestorsOf(scope.id, byId), scope] : [];
  const flow = perspective === 'flows' ? model.flows.find((f) => f.id === flowId) : undefined;
  const diagram = perspective === 'diagrams' ? model.diagrams.find((d) => d.id === diagramId) : undefined;
  const rootName = model.name && model.name !== 'Architecture' ? model.name : repo.name || model.name;
  const atRoot = perspective === 'structure' ? !scopeId : perspective === 'flows' ? !flow : perspective === 'diagrams' ? !diagram : perspective === 'docs' ? !docTitle : true;

  return (
    <nav className="breadcrumb" aria-label="Scope">
      <Mark />
      {editing ? (
        <input
          className="crumb-input"
          autoFocus
          defaultValue={rootName}
          aria-label="Model name"
          onBlur={(e) => {
            setEditing(false);
            if (e.target.value.trim() && e.target.value.trim() !== rootName) renameModel(e.target.value);
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') setEditing(false);
          }}
        />
      ) : (
        <button
          type="button"
          className={cx('crumb', 'crumb-root', atRoot && 'is-current')}
          onClick={() =>
            perspective === 'flows'
              ? openFlow(undefined)
              : perspective === 'diagrams'
                ? openDiagram(diagramId)
                : perspective === 'docs'
                  ? openDoc(undefined)
                  : perspective === 'decisions'
                    ? selectDecision(undefined)
                    : perspective === 'requirements'
                      ? selectRequirement(undefined)
                      : enterScope(undefined)
          }
          onDoubleClick={() => setEditing(true)}
          title={atRoot ? `${rootName} · Double-click to rename` : rootName}
        >
          {rootName}
        </button>
      )}
      {crumbs.map((el, i) => (
        <span key={el.id} className="crumb-step">
          <ChevronRight size={13} strokeWidth={1.6} className="crumb-sep" aria-hidden />
          <button
            type="button"
            className={cx('crumb', i === crumbs.length - 1 && 'is-current')}
            onClick={() => enterScope(el.id)}
            title={el.name}
            aria-current={i === crumbs.length - 1 ? 'location' : undefined}
          >
            {el.name}
          </button>
        </span>
      ))}
      {(flow ?? diagram ?? docTitle) && (
        <span className="crumb-step">
          <ChevronRight size={13} strokeWidth={1.6} className="crumb-sep" aria-hidden />
          <span className="crumb is-current" title={flow?.name ?? diagram?.name ?? docTitle}>{flow?.name ?? diagram?.name ?? docTitle}</span>
        </span>
      )}
    </nav>
  );
}
