/**
 * The Decisions perspective: what has been asked, assumed and decided about the architecture, in one calm reading
 * column. Filters on top (status chips, then the element and the text), then the list grouped by the same words
 * as the chips: open, assumed, decided, history.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Download, Plus, X } from 'lucide-react';
import type { Decision, Element } from '../../shared/model.ts';
import { Picker } from '../chrome/Picker.tsx';
import { IconButton, Menu, Tip } from '../chrome/primitives.tsx';
import { Segmented } from '../inspector/fields.tsx';
import { onCanvasCommand } from '../lib/commands.ts';
import { cx } from '../lib/dom.ts';
import { KindIcon } from '../lib/kinds.tsx';
import { scopePath, useIndex, type ModelIndex } from '../state/selectors.ts';
import { decisionFilterOf, decisionFilterState, openDecision, setState, useStore } from '../state/store.ts';
import { createDecision, exportDecisions, type DraftKind } from './actions.ts';
import { DecisionDraft } from './DecisionDraft.tsx';
import { DecisionRow } from './DecisionRow.tsx';
import { filterDecisions, groupDecisions, inListOrder, revealIn, STATUS_CHIPS, type FilteredDecisions, type StatusChip } from './filter.ts';
import { STATUS_ICON, StatusIcon } from './glyph.tsx';

export function DecisionsView() {
  const model = useStore((s) => s.model);
  const statuses = useStore((s) => s.decisionStatuses);
  const about = useStore((s) => s.decisionAbout);
  const only = useStore((s) => s.decisionOnly);
  const query = useStore((s) => s.decisionQuery);
  const selected = useStore((s) => s.model.decisions.find((d) => d.id === s.decisionId));
  const index = useIndex();
  const [draft, setDraft] = useState<DraftKind | null>(null);

  const filtered = useMemo(() => filterDecisions(model, { statuses, about, only, query }), [model, statuses, about, only, query]);
  const groups = useMemo(() => groupDecisions(filtered.list), [filtered.list]);
  const aboutEl = about ? index.byId.get(about) : undefined;
  // Including what is inside, the filtered element's chip stands out, so a row about something deeper reads as such.
  const marked = aboutEl && !only ? aboutEl.id : undefined;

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
    const filter = decisionFilterOf(s);
    const next = revealIn(filter, decision, s.model);
    if (next !== filter) setState(decisionFilterState(next));
  }, [selectedId, selectedStatus]);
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
              <Filters filtered={filtered} aboutEl={aboutEl} index={index} onNew={setDraft} list={inListOrder(groups)} />
              {draftRow}
              {STATUS_CHIPS.map((c) => (
                <Group key={c.id} label={c.label} decisions={groups[c.id]} index={index} marked={marked} />
              ))}
              {!filtered.list.length && !draft && <p className="dec-none">No decisions match these filters.</p>}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Group({ label, decisions, index, marked }: { label: string; decisions: Decision[]; index: ModelIndex; marked?: string }) {
  if (!decisions.length) return null;
  return (
    <section className="dec-group">
      <h2 className="section-label dec-group-label">{label}</h2>
      <ul className="dec-list">
        {decisions.map((d) => (
          <DecisionRow key={d.id} decision={d} index={index} marked={marked} />
        ))}
      </ul>
    </section>
  );
}

function Filters({
  filtered,
  aboutEl,
  index,
  onNew,
  list,
}: {
  filtered: FilteredDecisions;
  aboutEl: Element | undefined;
  index: ModelIndex;
  onNew: (kind: DraftKind) => void;
  list: Decision[];
}) {
  const statuses = useStore((s) => s.decisionStatuses);
  const only = useStore((s) => s.decisionOnly);
  const query = useStore((s) => s.decisionQuery);
  const [picking, setPicking] = useState(false);
  const [menu, setMenu] = useState(false);
  const aboutRef = useRef<HTMLButtonElement>(null);
  const newRef = useRef<HTMLButtonElement>(null);
  const elements = useMemo(
    () => [...index.byId.values()].map((e) => ({ id: e.id, label: e.name, detail: scopePath(e, index) || undefined, icon: <KindIcon kind={e.kind} size={13} /> })),
    [index],
  );
  const toggle = (chip: StatusChip) =>
    setState({ decisionStatuses: statuses.includes(chip) ? statuses.filter((c) => c !== chip) : STATUS_CHIPS.map((c) => c.id).filter((c) => c === chip || statuses.includes(c)) });
  return (
    <div className="dec-filters">
      <div className="dec-filter-row">
        <div className="dec-chips" role="group" aria-label="Statuses">
          {STATUS_CHIPS.map((c) => {
            const on = statuses.includes(c.id);
            const count = filtered.counts[c.id];
            return (
              <Tip key={c.id} label={c.meaning}>
                <button type="button" className={cx('dec-chip', on && 'is-on', !count && 'is-empty')} aria-pressed={on} onClick={() => toggle(c.id)}>
                  <StatusIcon status={c.glyph} />
                  {c.label}
                  <span className="dec-count">{count}</span>
                </button>
              </Tip>
            );
          })}
        </div>
        <span className="dec-actions">
          <button ref={newRef} type="button" className="btn btn-small" aria-haspopup="menu" onClick={() => setMenu(true)}>
            <Plus size={14} strokeWidth={1.8} aria-hidden />
            New
            <ChevronDown size={13} strokeWidth={1.7} aria-hidden />
          </button>
          <IconButton icon={Download} label="Export the list as Markdown" size={15} disabled={!list.length} onClick={() => exportDecisions(list, aboutEl ? `Decisions about ${aboutEl.name}` : undefined)} />
        </span>
      </div>
      <div className="dec-filter-row">
        <span className={cx('dec-about-filter', aboutEl && 'is-set')}>
          <Tip label={aboutEl ? 'Choose another element' : 'Only decisions about one element'}>
            <button ref={aboutRef} type="button" className="dec-about-btn" aria-haspopup="dialog" onClick={() => setPicking(true)}>
              {aboutEl ? (
                <>
                  <KindIcon kind={aboutEl.kind} size={13} />
                  <span>{aboutEl.name}</span>
                </>
              ) : (
                <>
                  All elements
                  <ChevronDown size={13} strokeWidth={1.7} aria-hidden />
                </>
              )}
            </button>
          </Tip>
          {aboutEl && (
            <button type="button" className="dec-about-clear" aria-label="Show decisions about all elements" onClick={() => setState({ decisionAbout: undefined, decisionOnly: false })}>
              <X size={13} strokeWidth={1.8} aria-hidden />
            </button>
          )}
        </span>
        {aboutEl && filtered.scope && (
          <Segmented
            label="Which decisions about the element"
            className="dec-scope"
            value={only ? 'only' : 'inside'}
            onChange={(v) => setState({ decisionOnly: v === 'only' })}
            options={[
              { value: 'only', label: <ScopeLabel text="This element" count={filtered.scope.only} />, tip: `Only decisions about ${aboutEl.name} itself` },
              { value: 'inside', label: <ScopeLabel text="Including inside" count={filtered.scope.inside} />, tip: `Also decisions about what is inside ${aboutEl.name}` },
            ]}
          />
        )}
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

function ScopeLabel({ text, count }: { text: string; count: number }) {
  return (
    <>
      {text}
      <span className="dec-count">{count}</span>
    </>
  );
}
