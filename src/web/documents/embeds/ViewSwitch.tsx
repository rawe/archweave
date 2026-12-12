import { embedViews } from '../../../shared/documents/embeds.ts';
import type { ItemRef } from '../../../shared/documents/refs.ts';
import type { Model } from '../../../shared/model.ts';
import { cx } from '../../lib/dom.ts';

/** The views an embedded item can be shown through, as a small segmented control; nothing when it has only one. */
export function ViewSwitch({ item, view, model, onChange }: { item: ItemRef; view?: string; model: Model; onChange: (view: string) => void }) {
  const views = embedViews(model, item);
  if (views.length < 2) return null;
  const current = views.find((v) => v.id === view)?.id ?? views[0]!.id;
  return (
    <span className="embed-views" role="radiogroup" aria-label="View">
      {views.map((v) => (
        <button key={v.id} type="button" role="radio" aria-checked={v.id === current} className={cx('embed-view', v.id === current && 'is-active')} onClick={() => onChange(v.id)}>
          {v.label}
        </button>
      ))}
    </span>
  );
}
