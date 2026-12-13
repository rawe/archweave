import { Link2, Trash } from 'lucide-react';
import { REQUIREMENT_STATUSES, type Requirement } from '../../shared/model.ts';
import { REQUIREMENT_STATUS_LABEL, REQUIREMENT_STATUS_MEANING } from '../../shared/requirements.ts';
import { Tip } from '../chrome/primitives.tsx';
import { ElementScope } from '../inspector/ElementScope.tsx';
import { InlineText, MarkdownField, Section, Segmented } from '../inspector/fields.tsx';
import { Documents } from '../inspector/sections.tsx';
import { useTextFocus } from '../inspector/NewRecordInspector.tsx';
import { relativeTime } from '../lib/format.ts';
import { useIndex } from '../state/selectors.ts';
import { copyRequirementLink, deleteRequirement, patchRequirement } from './actions.ts';
import { RequirementDecisions } from './RecordLinks.tsx';
import { ITEM_ICON } from '../lib/icons.ts';

const STATUS_OPTIONS = REQUIREMENT_STATUSES.map((value) => ({ value, label: REQUIREMENT_STATUS_LABEL[value], tip: REQUIREMENT_STATUS_MEANING[value] }));

export function RequirementInspector({ requirement }: { requirement: Requirement }) {
  const index = useIndex();
  const patch = (change: Parameters<typeof patchRequirement>[1]) => patchRequirement(requirement.id, change);
  const writeText = useTextFocus(requirement.id);
  return (
    <div className="inspector-body">
      <header className="insp-head">
        <div className="insp-title-row is-top">
          <span className="insp-kind dec-insp-glyph">
            <ITEM_ICON.requirement size={17} strokeWidth={1.7} aria-hidden />
          </span>
          <InlineText className="insp-name" value={requirement.title} label="Title" allowEmpty={false} maxLength={200} onCommit={(title) => patch({ title })} />
        </div>
      </header>
      <Segmented label="Status" className="dec-status" value={requirement.status} options={STATUS_OPTIONS} onChange={(status) => patch({ status })} />
      <ElementScope
        label="Applies to"
        about={requirement.about}
        index={index}
        onAdd={(id) => patch({ addAbout: [id] })}
        onRemove={(id) => patch({ removeAbout: [id] })}
      />
      <Section label="Description">
        <MarkdownField
          value={requirement.description ?? ''}
          label="Description"
          placeholder="Add details or an acceptance example"
          autoEdit={writeText}
          onCommit={(description) => patch({ description })}
        />
      </Section>
      <RequirementDecisions requirement={requirement} />
      <Documents type="requirement" id={requirement.id} label="Mentioned in" />
      <p className="dec-insp-dates">
        Created by {requirement.author === 'agent' ? 'the agent' : 'you'} · <time dateTime={requirement.createdAt}>{relativeTime(requirement.createdAt)}</time>
        {requirement.updatedAt !== requirement.createdAt && <> · Updated <time dateTime={requirement.updatedAt}>{relativeTime(requirement.updatedAt)}</time></>}
      </p>
      <footer className="insp-foot">
        <button type="button" className="foot-btn" onClick={() => copyRequirementLink(requirement)}>
          <Link2 size={14} strokeWidth={1.7} aria-hidden />
          Copy link
        </button>
        <span className="foot-spacer" />
        <Tip label="Delete" side="top">
          <button type="button" className="foot-btn is-danger" aria-label={`Delete ${requirement.title}`} onClick={() => deleteRequirement(requirement)}>
            <Trash size={14} strokeWidth={1.7} />
          </button>
        </Tip>
      </footer>
    </div>
  );
}
