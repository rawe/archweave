// What a view shows while it holds nothing: one line and the view's own New control, the same in every view.
// What a view is for lives in its help (the info button in the active tab), so nothing here explains it.
import type { ReactNode, Ref } from 'react';
import { ChevronDown, Plus } from 'lucide-react';
import type { ViewKey } from '../../shared/model.ts';
import { VIEW_ICON } from '../lib/icons.ts';
import { VIEWS } from '../../shared/labels.ts';

export function EmptyView({ view, text, children }: { view: ViewKey; text?: string; children: ReactNode }) {
  const Icon = VIEW_ICON[view];
  return (
    <div className="empty-view">
      <Icon className="empty-view-icon" size={32} strokeWidth={1.4} aria-hidden />
      <p>{text ?? `No ${VIEWS[view].name.toLowerCase()} yet.`}</p>
      <div className="empty-view-actions">{children}</div>
    </div>
  );
}

/** A view's New button: a small button with a plus, and a chevron when it opens a menu of what to create. */
export function NewButton({ label, onClick, menu, buttonRef }: { label: string; onClick: () => void; menu?: boolean; buttonRef?: Ref<HTMLButtonElement> }) {
  return (
    <button ref={buttonRef} type="button" className="btn btn-small" aria-haspopup={menu ? 'menu' : undefined} onClick={onClick}>
      <Plus size={14} strokeWidth={1.8} aria-hidden />
      {label}
      {menu && <ChevronDown size={13} strokeWidth={1.7} aria-hidden />}
    </button>
  );
}
