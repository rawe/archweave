/**
 * The Decisions perspective: what has been asked, assumed and decided about the architecture, in one calm reading
 * column. Filters on top, then the decisions that need attention, the decided ones and the folded history.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Download, Plus, X } from 'lucide-react';
import type { Decision, Element } from '../../shared/model.ts';
import { Picker } from '../chrome/Picker.tsx';
import { IconButton, Menu } from '../chrome/primitives.tsx';
import { Segmented } from '../inspector/fields.tsx';
import { onCanvasCommand } from '../lib/commands.ts';
import { cx } from '../lib/dom.ts';
import { KindIcon } from '../lib/kinds.tsx';
import { scopePath, useIndex, type ModelIndex } from '../state/selectors.ts';
import { openDecision, setState, useStore } from '../state/store.ts';
import { createDecision, exportDecisions, type DraftKind } from './actions.ts';
import { DecisionDraft } from './DecisionDraft.tsx';
import { DecisionRow } from './DecisionRow.tsx';
import { filterDecisions, groupDecisions, inListOrder, revealIn, STATUS_FILTERS, type StatusFilter } from './filter.ts';
import { STATUS_ICON } from './glyph.tsx';

export function DecisionsView() {
  const model = useStore((s) => s.model);
  const status = useStore((s) => s.decisionStatus);
  const about = useStore((s) => s.decisionAbout);
  const query = useStore((s) => s.decisionQuery);
  const selected = useStore((s) => s.model.decisions.find((d) => d.id === s.decisionId));
  const index = useIndex();
  const [draft, setDraft] = useState<DraftKind | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  const { list, counts } = useMemo(() => filterDecisions(model, { status, about, query }), [model, status, about, query]);
  const groups = useMemo(() => groupDecisions(list), [list]);
  const aboutEl = about ? index.byId.get(about) : undefined;

  useEffect(
    () =>
      onCanvasCommand((cmd) => {
        if (cmd === 'compose' || cmd === 'new-question') setDraft('question');
        else if (cmd === 'new-decision') setDraft('decision');
      }),
    [],
  );
  // A decision selected from the address or by Back, or one whose status just changed, stays listed: the filters
  // widen just enough to show it.
  const selectedId = selected?.id;
  const selectedStatus = selected?.status;
  useEffect(() => {
    const s = useStore.getState();
    const decision = s.model.decisions.find((d) => d.id === selectedId);
    if (!decision) return;
    const filter = revealIn({ status: s.decisionStatus, about: s.decisionAbout, query: s.decisionQuery }, decision, s.model);
    setState({ decisionStatus: filter.status, decisionAbout: filter.about, decisionQuery: filter.query });
  }, [selectedId, selectedStatus]);
  // A selected decision of the history is shown, not folded away.
  const selectedInHistory = !!selected && groups.history.some((d) => d.id === selected.id);
  useEffect(() => {
    if (selectedInHistory) setHistoryOpen(true);
  }, [selectedInHistory]);
  // Opened from elsewhere: bring the row into view.
  const revealToken = useStore((s) => s.revealToken);
  useEffect(() => {
    const id = useStore.getState().decisionId;
    if (id) requestAnimationFrame(() => document.querySelector(`[data-decision="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' }));
  }, [revealToken]);

  const create = (title: string, kind: DraftKind) => openDecision(createDecision({ title, kind, about }));
  const draftRow = draft && <DecisionDraft kind={draft} aboutName={aboutEl?.name} onCreate={create} onDone={() => setDraft(null)} />;

  return (
    <div className={cx('decisions-view', selected && 'has-inspector')}>
      <div className="decisions-scroll">
        <div className="decisions-column">
          {!model.decisions.length && !draft ? (
            <div className="docs-empty decisions-empty">
              <p>
                Decisions keep the questions that came up about the architecture and how they were settled, at the elements they concern, so
                nobody has to ask twice. Your agent records its open questions and assumptions here too, for you to decide.
              </p>
              <div className="decisions-empty-actions">
                <button type="button" className="btn" onClick={() => setDraft('question')}>
                  New question
                </button>
                <button type="button" className="btn" onClick={() => setDraft('decision')}>
                  New decision
                </button>
              </div>
            </div>
          ) : (
            <>
              <Filters counts={counts} aboutEl={aboutEl} index={index} onNew={setDraft} list={inListOrder(groups)} />
              {draftRow}
              <Group label="Needs attention" decisions={groups.attention} index={index} />
              <Group label="Decided" decisions={groups.decided} index={index} />
              {groups.history.length > 0 && (
                <section className="dec-group">
                  <button type="button" className="fold dec-fold" aria-expanded={historyOpen} onClick={() => setHistoryOpen((v) => !v)}>
                    <ChevronRight size={12} strokeWidth={1.8} className={cx('fold-chev', historyOpen && 'is-open')} aria-hidden />
                    History ({groups.history.length})
                  </button>
                  {historyOpen && <Rows decisions={groups.history} index={index} />}
                </section>
              )}
              {!list.length && !draft && <p className="dec-none">No decisions match these filters.</p>}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Group({ label, decisions, index }: { label: string; decisions: Decision[]; index: ModelIndex }) {
  if (!decisions.length) return null;
  return (
    <section className="dec-group">
      <h2 className="section-label dec-group-label">{label}</h2>
      <Rows decisions={decisions} index={index} />
    </section>
  );
}

function Rows({ decisions, index }: { decisions: Decision[]; index: ModelIndex }) {
  return (
    <ul className="dec-list">
      {decisions.map((d) => (
        <DecisionRow key={d.id} decision={d} index={index} />
      ))}
    </ul>
  );
}

function Filters({
  counts,
  aboutEl,
  index,
  onNew,
  list,
}: {
  counts: Record<StatusFilter, number>;
  aboutEl: Element | undefined;
  index: ModelIndex;
  onNew: (kind: DraftKind) => void;
  list: Decision[];
}) {
  const status = useStore((s) => s.decisionStatus);
  const query = useStore((s) => s.decisionQuery);
  const [picking, setPicking] = useState(false);
  const [menu, setMenu] = useState(false);
  const aboutRef = useRef<HTMLButtonElement>(null);
  const newRef = useRef<HTMLButtonElement>(null);
  const elements = useMemo(
    () => [...index.byId.values()].map((e) => ({ id: e.id, label: e.name, detail: scopePath(e, index) || undefined, icon: <KindIcon kind={e.kind} size={13} /> })),
    [index],
  );
  return (
    <div className="dec-filters">
      <div className="dec-filter-row">
        <Segmented
          label="Statuses"
          className="dec-status-filter"
          value={status}
          onChange={(decisionStatus) => setState({ decisionStatus })}
          options={STATUS_FILTERS.map((f) => ({
            value: f.id,
            label: (
              <>
                {f.label}
                <span className="dec-count">{counts[f.id]}</span>
              </>
            ),
          }))}
        />
        <span className="foot-spacer" />
        <button ref={newRef} type="button" className="btn btn-small" aria-haspopup="menu" onClick={() => setMenu(true)}>
          <Plus size={14} strokeWidth={1.8} aria-hidden />
          New
          <ChevronDown size={13} strokeWidth={1.7} aria-hidden />
        </button>
        <IconButton icon={Download} label="Export the list as Markdown" size={15} disabled={!list.length} onClick={() => exportDecisions(list, aboutEl ? `Decisions about ${aboutEl.name}` : undefined)} />
      </div>
      <div className="dec-filter-row">
        <span className={cx('dec-about-filter', aboutEl && 'is-set')}>
          <button ref={aboutRef} type="button" className="dec-about-btn" aria-haspopup="dialog" onClick={() => setPicking(true)}>
            {aboutEl ? (
              <>
                <KindIcon kind={aboutEl.kind} size={13} />
                <span>{aboutEl.name} and inside</span>
              </>
            ) : (
              'All elements'
            )}
            <ChevronDown size={13} strokeWidth={1.7} aria-hidden />
          </button>
          {aboutEl && (
            <button type="button" className="dec-about-clear" aria-label="Show decisions about all elements" onClick={() => setState({ decisionAbout: undefined })}>
              <X size={13} strokeWidth={1.8} aria-hidden />
            </button>
          )}
        </span>
        <input
          className="rail-filter dec-query"
          value={query}
          placeholder="Filter decisions"
          aria-label="Filter decisions"
          onChange={(e) => setState({ decisionQuery: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              setState({ decisionQuery: '' });
              e.currentTarget.blur();
            }
          }}
        />
      </div>
      {picking && (
        <Picker
          anchor={aboutRef}
          placeholder="Decisions about…"
          items={elements}
          onClose={() => setPicking(false)}
          onPick={(item) => setState({ decisionAbout: item.id })}
        />
      )}
      {menu && (
        <Menu
          anchor={newRef}
          align="end"
          onClose={() => setMenu(false)}
          items={[
            { label: 'Question', icon: STATUS_ICON.open, keys: 'N', onSelect: () => onNew('question') },
            { label: 'Decision', icon: STATUS_ICON.decided, onSelect: () => onNew('decision') },
          ]}
        />
      )}
    </div>
  );
}
