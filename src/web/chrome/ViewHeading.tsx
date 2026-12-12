import type { ViewKey } from '../../shared/model.ts';
import { VIEWS } from '../../shared/labels.ts';
import { cx } from '../lib/dom.ts';

/**
 * The view's full name and one sentence on what it holds, both from `VIEWS`, so the heading always matches the tab
 * and the help. Placed by the view: at the top of its list rail, above its reading column, or floating on its canvas.
 */
export function ViewHeading({ view, className }: { view: ViewKey; className?: string }) {
  const { name, summary } = VIEWS[view];
  return (
    <header className={cx('view-heading', className)}>
      <h1 className="view-heading-name">{name}</h1>
      <p className="view-heading-summary">{summary}</p>
    </header>
  );
}
