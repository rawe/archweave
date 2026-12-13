import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, Check, Copy } from 'lucide-react';
import type { JournalEntry, StaleLink } from '../../shared/model.ts';
import { linkProblem, ownerName, refreshStale, repairLinks, showLinkOwner } from '../state/codeLinks.ts';
import { navigateToElement, navigateToEntry, openDecision, setOverlay, useStore } from '../state/store.ts';
import { NEEDS_ATTENTION } from '../../shared/decisions.ts';
import { StatusIcon } from '../decisions/glyph.tsx';
import { groupByFile } from '../lib/codeRefs.ts';
import { copyText, cx } from '../lib/dom.ts';
import { lineRange, plural, relativeTime } from '../lib/format.ts';
import { KindIcon } from '../lib/kinds.tsx';
import { Tip, useDismiss } from './primitives.tsx';
import { ITEM_ICON } from '../lib/icons.ts';

export function mcpUrl(): string {
  return `${location.origin}/mcp`;
}

export function mcpConfig(): string {
  return JSON.stringify({ mcpServers: { archweave: { type: 'http', url: mcpUrl() } } }, null, 2);
}

export function PresenceButton({ buttonRef }: { buttonRef: RefObject<HTMLButtonElement | null> }) {
  const agent = useStore((s) => s.agent);
  const ever = useStore((s) => s.agentEverSeen);
  const overlay = useStore((s) => s.overlay);
  const attention = useStore((s) => s.stale.length);
  const status = agent.connected
    ? `Agent connected${agent.clientName ? ` · ${agent.clientName}` : ''}`
    : ever
      ? `Agent away${agent.lastSeenAt ? ` · seen ${relativeTime(agent.lastSeenAt)}` : ''}`
      : 'No agent connected yet';
  const label = attention ? `${status} · ${plural(attention, 'code link')} ${attention === 1 ? 'needs' : 'need'} attention` : status;
  return (
    <Tip label={`${label}. Activity`}>
      <button
        ref={buttonRef}
        type="button"
        className={cx('icon-btn', 'presence', overlay === 'activity' && 'is-active')}
        aria-label={`${label}. Show activity`}
        aria-expanded={overlay === 'activity'}
        onClick={() => setOverlay(overlay === 'activity' ? null : 'activity')}
      >
        <span className={cx('presence-dot', agent.connected ? 'is-on' : ever ? 'is-away' : 'is-never')} aria-hidden />
        {attention > 0 && <span className="presence-attention" aria-hidden />}
      </button>
    </Tip>
  );
}

export function ConnectSnippet({ compact }: { compact?: boolean }) {
  const [copied, setCopied] = useState(false);
  const text = mcpConfig();
  return (
    <div className={cx('snippet', compact && 'is-compact')}>
      <code>{text}</code>
      <Tip label={copied ? 'Copied' : 'Copy config'} side="top">
        <button
          type="button"
          className="icon-btn snippet-copy"
          aria-label="Copy MCP config"
          onClick={() =>
            void copyText(text).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1400);
            })
          }
        >
          {copied ? <Check size={14} strokeWidth={1.8} /> : <Copy size={14} strokeWidth={1.7} />}
        </button>
      </Tip>
    </div>
  );
}

export function ActivityPopover({ anchor }: { anchor: RefObject<HTMLElement | null> }) {
  const journal = useStore((s) => s.journal);
  const ever = useStore((s) => s.agentEverSeen);
  const agent = useStore((s) => s.agent);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const [, tick] = useState(0);
  useDismiss(ref, true, () => setOverlay(null), anchor);
  useLayoutEffect(() => {
    const r = anchor.current?.getBoundingClientRect();
    if (r) setPos({ top: r.bottom + 8, right: Math.max(12, Math.min(window.innerWidth - 372, window.innerWidth - r.right - 8)) });
  }, [anchor]);
  useEffect(() => refreshStale(0), []);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);
  const entries = [...journal].reverse().slice(0, 80);

  return createPortal(
    <div ref={ref} className="popover activity" role="dialog" aria-label="Activity" style={pos ?? { top: -9999, right: 0 }}>
      {!ever ? (
        <div className="activity-connect">
          <p className="activity-lead">No agent has connected yet.</p>
          <p className="muted">Add ArchWeave to your coding agent as an MCP server:</p>
          <ConnectSnippet />
          <p className="muted small">
            Server URL <code className="mono">{mcpUrl()}</code>
          </p>
        </div>
      ) : (
        <div className="activity-status">
          <span className={cx('presence-dot', agent.connected ? 'is-on' : 'is-away')} aria-hidden />
          {agent.connected ? (agent.clientName ? `${agent.clientName} is connected` : 'An agent is connected') : `Agent last seen ${relativeTime(agent.lastSeenAt) || 'a while ago'}`}
        </div>
      )}
      <CodeLinksCheck />
      <NeedsAttention />
      <OpenNotes />
      {entries.length > 0 ? (
        <ol className="activity-list">
          {entries.map((e) => (
            <ActivityRow key={`${e.revision}-${e.at}`} entry={e} />
          ))}
        </ol>
      ) : (
        ever && <p className="activity-empty muted">Nothing has changed yet.</p>
      )}
    </div>,
    document.body,
  );
}

/** Every code link that needs attention, by file, with one button for the moved ones. Absent when all links match. */
function CodeLinksCheck() {
  const stale = useStore((s) => s.stale);
  const model = useStore((s) => s.model);
  const [busy, setBusy] = useState(false);
  if (!stale.length) return null;
  const moved = stale.filter((l) => l.reason === 'moved' && l.suggestion).length;
  return (
    <section className="links-check" aria-label="Code links that need attention">
      <div className="links-head">
        <span className="links-title">
          {plural(stale.length, 'code link')} {stale.length === 1 ? 'needs' : 'need'} attention
        </span>
        {moved > 0 && (
          <button
            type="button"
            className="btn btn-small"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void repairLinks().finally(() => setBusy(false));
            }}
          >
            Re-anchor {plural(moved, 'moved link')}
          </button>
        )}
      </div>
      {groupByFile(stale).map((group) => (
        <div key={group.path} className="links-file">
          <div className="links-path mono">{group.path}</div>
          <ul>
            {group.links.map((link, i) => (
              <li key={`${link.ownerType}-${link.ownerId}-${link.step ?? ''}-${link.ref.symbol ?? ''}-${link.ref.startLine ?? ''}-${i}`}>
                <button
                  type="button"
                  className="links-row"
                  onClick={() => {
                    setOverlay(null);
                    showLinkOwner(link);
                  }}
                >
                  <OwnerIcon link={link} />
                  <span className="links-row-text">
                    <span className="links-owner">{sentenceStart(ownerName(model, link))}</span>
                    {(link.ref.symbol || link.ref.startLine) && (
                      <span className="links-where mono">
                        {link.ref.symbol}
                        {link.ref.symbol && link.ref.startLine ? ' · ' : ''}
                        {link.ref.startLine ? `L${lineRange(link.ref.startLine, link.ref.endLine)}` : ''}
                      </span>
                    )}
                    <span className="links-problem">{linkProblem(link)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

/** Open and assumed decisions across the model, newest first, each opening the decision. Absent when there are none. */
function NeedsAttention() {
  const model = useStore((s) => s.model);
  const waiting = model.decisions.filter((d) => NEEDS_ATTENTION.includes(d.status)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  if (!waiting.length) return null;
  const byId = new Map(model.elements.map((e) => [e.id, e]));
  return (
    <section className="links-check" aria-label="Decisions that need attention">
      <div className="links-head">
        <span className="links-title">
          {plural(waiting.length, 'decision')} {waiting.length === 1 ? 'needs' : 'need'} attention
        </span>
      </div>
      <ul>
        {waiting.map((d) => (
          <li key={d.id}>
            <button
              type="button"
              className="activity-row decision-row"
              onClick={() => {
                setOverlay(null);
                openDecision(d.id);
              }}
            >
              <StatusIcon status={d.status} size={13} className="activity-glyph" />
              <span className="links-row-text">
                <span className="note-row-text">{d.title}</span>
                {d.about.some((id) => byId.has(id)) && (
                  <span className="note-row-owner">
                    {d.about
                      .map((id) => byId.get(id))
                      .filter((e) => !!e)
                      .map((e) => (
                        <span key={e.id} className="note-row-owner-item">
                          <KindIcon kind={e.kind} size={12} />
                          <span>{e.name}</span>
                        </span>
                      ))}
                  </span>
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Open notes across the model, oldest first, each leading to its element. Absent when there are none. */
function OpenNotes() {
  const model = useStore((s) => s.model);
  const notes = model.elements
    .flatMap((el) => el.notes.filter((n) => !n.resolved).map((note) => ({ note, el })))
    .sort((a, b) => a.note.createdAt.localeCompare(b.note.createdAt));
  if (!notes.length) return null;
  return (
    <section className="links-check" aria-label="Open notes">
      <div className="links-head">
        <span className="links-title">{plural(notes.length, 'open note')}</span>
      </div>
      <ul>
        {notes.map(({ note, el }) => (
          <li key={`${el.id}-${note.id}`}>
            <button
              type="button"
              className={cx('activity-row', 'note-row', `by-${note.author}`)}
              onClick={() => {
                setOverlay(null);
                navigateToElement(el.id);
              }}
            >
              <span className="activity-author" aria-label={note.author === 'agent' ? 'Agent' : 'You'} />
              <span className="links-row-text">
                <span className="note-row-text">{note.text}</span>
                <span className="note-row-owner">
                  <KindIcon kind={el.kind} size={12} />
                  <span>{el.name}</span>
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function OwnerIcon({ link }: { link: StaleLink }) {
  const kind = useStore((s) => (link.ownerType === 'element' ? s.model.elements.find((e) => e.id === link.ownerId)?.kind : undefined));
  if (kind) return <KindIcon kind={kind} size={13} />;
  if (link.ownerType === 'flow') return <ITEM_ICON.flow size={13} strokeWidth={1.6} aria-hidden className="links-icon" />;
  return <ArrowRight size={13} strokeWidth={1.6} aria-hidden className="links-icon" />;
}

function sentenceStart(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function ActivityRow({ entry }: { entry: JournalEntry }) {
  return (
    <li>
      <button
        type="button"
        className={cx('activity-row', `by-${entry.actor}`)}
        onClick={() => {
          setOverlay(null);
          navigateToEntry(entry);
        }}
      >
        <span className="activity-author" aria-label={entry.actor === 'agent' ? 'Agent' : 'You'} />
        <span className="activity-summary">{entry.summary}</span>
        <time className="activity-time" dateTime={entry.at}>
          {relativeTime(entry.at)}
        </time>
      </button>
    </li>
  );
}
