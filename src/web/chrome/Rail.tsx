import type { ReactNode } from 'react';
import { PanelLeftClose, PanelLeft } from 'lucide-react';
import type { ViewKey } from '../../shared/model.ts';
import { useNarrow } from '../lib/useMedia.ts';
import { IconButton } from './primitives.tsx';
import { ViewHeading } from './ViewHeading.tsx';

/** Shared list rail, headed by the view's name. On narrow screens the list floats over the workspace until a choice is made. */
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
  if (!open)
    return (
      <div className="rail-collapsed">
        <IconButton icon={PanelLeft} label={`Show ${label.toLowerCase()}`} side="right" onClick={onToggle} />
      </div>
    );
  return (
    <nav className="rail" aria-label={label}>
      <ViewHeading view={view} className="rail-heading" />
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
        <IconButton icon={PanelLeftClose} label="Hide list" side="right" size={15} onClick={onToggle} />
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
