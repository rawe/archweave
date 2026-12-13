import type { ReactNode } from 'react';
import { PanelLeftClose, PanelLeft } from 'lucide-react';
import type { ViewKey } from '../../shared/model.ts';
import { useNarrow } from '../lib/useMedia.ts';
import { IconButton } from './primitives.tsx';
import { VIEWS } from '../../shared/labels.ts';

/**
 * Shared list rail, headed by the view's name. One button hides and shows it, and it stays where it is: at the rail's
 * top left when open, alone in the same spot when hidden. On narrow screens the list floats over the workspace until a
 * choice is made.
 */
export function Rail({
  view,
  open,
  onToggle,
  label,
  filter,
  onFilter,
  placeholder,
  children,
  footer,
}: {
  view: ViewKey;
  open: boolean;
  onToggle: () => void;
  label: string;
  filter: string;
  onFilter: (v: string) => void;
  placeholder: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const narrow = useNarrow();
  const toggle = (
    <IconButton
      icon={open ? PanelLeftClose : PanelLeft}
      label={open ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
      side="right"
      size={15}
      className="rail-toggle"
      aria-expanded={open}
      onClick={onToggle}
    />
  );
  if (!open) return <div className="rail-collapsed">{toggle}</div>;
  return (
    <nav className="rail" aria-label={label}>
      <header className="rail-head">
        {toggle}
        <h1 className="rail-title">{VIEWS[view].name}</h1>
      </header>
      <div className="rail-top">
        <input
          className="rail-filter"
          value={filter}
          placeholder={placeholder}
          aria-label={`Filter ${label.toLowerCase()}`}
          onChange={(e) => onFilter(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              onFilter('');
              (e.target as HTMLElement).blur();
            }
          }}
        />
      </div>
      <div
        className="rail-list"
        onClick={(event) => {
          if (narrow && (event.target as Element).closest('.rail-item')) onToggle();
        }}
      >
        {children}
      </div>
      {footer && <div className="rail-foot">{footer}</div>}
    </nav>
  );
}
