import { useEffect, useMemo, useState } from 'react';
import { Download, Plus } from 'lucide-react';
import { REQUIREMENT_STATUSES, type Requirement } from '../../shared/model.ts';
import { REQUIREMENT_STATUS_LABEL, REQUIREMENT_STATUS_MEANING } from '../../shared/requirements.ts';
import { IconButton, Tip } from '../chrome/primitives.tsx';
import { AboutChips, ScopeFilter } from '../inspector/ElementScope.tsx';
import { onCanvasCommand } from '../lib/commands.ts';
import { cx } from '../lib/dom.ts';
import { relativeTime } from '../lib/format.ts';
import { useIndex, type ModelIndex } from '../state/selectors.ts';
import { openRequirement, requirementRevealState, selectRequirement, setState, useStore } from '../state/store.ts';
import { exportRequirements } from './actions.ts';
import { requirementList } from './filter.ts';
import { RequirementStatusIcon } from './glyph.tsx';
import { RequirementDraft } from './RequirementDraft.tsx';
import { ViewHeading } from '../chrome/ViewHeading.tsx';

export function RequirementsView() {
  const model = useStore((s) => s.model);
  const statuses = useStore((s) => s.requirementStatuses);
  const about = useStore((s) => s.requirementAbout);
  const only = useStore((s) => s.requirementOnly);
  const query = useStore((s) => s.requirementQuery);
  const selected = useStore((s) => s.model.requirements.find((r) => r.id === s.requirementId));
  const revealToken = useStore((s) => s.revealToken);
  const index = useIndex();
  const [draft, setDraft] = useState(false);
  const { list, counts, scope } = useMemo(() => requirementList(model, { statuses, about, only, query }), [model, statuses, about, only, query]);

  useEffect(() => onCanvasCommand((cmd) => {
    if (cmd === 'compose') setDraft(true);
  }), []);

  // Keep the selected row visible on navigation or edits, but let the user filter the list freely.
  useEffect(() => {
    const s = useStore.getState();
    const requirement = s.model.requirements.find((r) => r.id === s.requirementId);
    if (!requirement) return;
    const patch = requirementRevealState(s, requirement);
    if (patch) setState(patch);
    const frame = requestAnimationFrame(() => document.querySelector(`[data-requirement="${CSS.escape(requirement.id)}"]`)?.scrollIntoView({ block: 'nearest' }));
    return () => cancelAnimationFrame(frame);
  }, [selected?.id, selected?.updatedAt, selected?.status, revealToken]);

  const create = (
    <button type="button" className="btn btn-small" onClick={() => setDraft(true)}>
      <Plus size={14} strokeWidth={1.8} aria-hidden />
      New requirement
    </button>
  );
  return (
    <div className={cx('decisions-view', selected && 'has-inspector')}>
      <div className="decisions-scroll">
        <ViewHeading view="requirements" className="column-heading" />
        <div className="decisions-column">
          {!model.requirements.length && !draft ? (
            <div className="view-empty decisions-empty">
              <p>Requirements describe what must be true. Apply one to the whole project or to specific elements, then link the decisions that explain how to meet it.</p>
              {create}
            </div>
          ) : (
            <>
              <div className="dec-filters">
                <div className="dec-filter-row">
                  <div className="dec-chips" role="group" aria-label="Statuses">
                    {REQUIREMENT_STATUSES.map((status) => {
                      const on = statuses.includes(status);
                      return (
                        <Tip key={status} label={REQUIREMENT_STATUS_MEANING[status]}>
                          <button
                            type="button"
                            className={cx('dec-chip', on && 'is-on', !counts[status] && 'is-empty')}
                            aria-pressed={on}
                            onClick={() => setState({ requirementStatuses: on ? statuses.filter((s) => s !== status) : [...statuses, status] })}
                          >
                            <RequirementStatusIcon status={status} />
                            {REQUIREMENT_STATUS_LABEL[status]}
                            <span className="dec-count">{counts[status]}</span>
                          </button>
                        </Tip>
                      );
                    })}
                  </div>
                  <span className="dec-actions">
                    {create}
                    <IconButton
                      icon={Download}
                      label="Export the list as Markdown"
                      size={15}
                      disabled={!list.length}
                      onClick={() => exportRequirements(list, about ? `Requirements for ${index.byId.get(about)?.name ?? about}` : undefined)}
                    />
                  </span>
                </div>
                <ScopeFilter
                  records="requirements"
                  index={index}
                  about={about}
                  only={only}
                  query={query}
                  counts={scope}
                  onScope={(requirementAbout, requirementOnly) => setState({ requirementAbout, requirementOnly })}
                  onQuery={(requirementQuery) => setState({ requirementQuery })}
                />
              </div>
              {draft && <RequirementDraft about={about} onDone={() => setDraft(false)} onCreate={openRequirement} />}
              <ul className="dec-list" aria-label="Requirements">
                {list.map((r) => <RequirementRow key={r.id} requirement={r} index={index} marked={!only ? about : undefined} />)}
              </ul>
              {!list.length && !draft && <p className="dec-none">No requirements match these filters.</p>}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function RequirementRow({ requirement, index, marked }: { requirement: Requirement; index: ModelIndex; marked?: string }) {
  const selected = useStore((s) => s.requirementId === requirement.id);
  const fresh = useStore((s) => s.fresh[`requirement:${requirement.id}`]);
  const unseen = useStore((s) => !!s.unseen[`requirement:${requirement.id}`]);
  return (
    <li
      className={cx('dec-row req-row', selected && 'is-selected')}
      data-requirement={requirement.id}
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('.dec-about button')) selectRequirement(requirement.id);
      }}
    >
      {fresh && <span key={fresh} className="dec-ring" aria-hidden />}
      <div className="dec-row-body">
        <button type="button" className="dec-title" aria-current={selected || undefined}>{requirement.title}</button>
        {unseen && <span className="dot-agent dec-unseen" aria-label="Changed by the agent" />}
        {requirement.about.length
          ? <AboutChips about={requirement.about} index={index} marked={marked} />
          : <span className="dec-about dec-insp-quiet">Whole project</span>}
      </div>
      <span className="req-status" title={REQUIREMENT_STATUS_MEANING[requirement.status]}>
        <RequirementStatusIcon status={requirement.status} />
        {REQUIREMENT_STATUS_LABEL[requirement.status]}
      </span>
      <span className="dec-meta">
        {requirement.author === 'agent' && <span className="dec-author" aria-label="Recorded by the agent" title="Recorded by the agent" />}
        <time dateTime={requirement.updatedAt}>{relativeTime(requirement.updatedAt)}</time>
      </span>
    </li>
  );
}
