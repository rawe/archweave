/**
 * The slash menu (`/`) and the `@` link trigger. Both only decide what was asked for; the page shows the menu
 * and the target picker from the small store here, so this file stays free of React.
 */
import { type Editor, Extension, type Range } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import Suggestion from '@tiptap/suggestion';
import type { DocList } from '../../../shared/model.ts';
import type { RefType } from '../../../shared/documents/refs.ts';
import { fuzzyScore } from '../../lib/fuzzy.ts';

/** What the page should open the target picker for. */
export interface PickRequest {
  mode: 'embed' | 'link' | 'source';
  types?: RefType[];
  list?: DocList['type'];
  /** Only data structures, or only other elements. */
  elements?: 'data' | 'other';
  /** Opened by typing `@`: cancelling types it after all. */
  typedAt?: boolean;
  /** Screen position to anchor the picker at. */
  at: { x: number; y: number };
  /** For embeds and `@`: the text to replace (the typed "/flow"); for links: the selection. */
  range?: Range;
}

export interface SlashItem {
  id: string;
  label: string;
  hint?: string;
  keywords: string;
  group: 'Text' | 'Model';
  run: (editor: Editor, range: Range, ask: (request: Omit<PickRequest, 'at'>) => void) => void;
}

const block = (id: string, label: string, keywords: string, run: (editor: Editor) => void, hint?: string): SlashItem => ({
  id,
  label,
  keywords,
  hint,
  group: 'Text',
  run: (editor, range) => {
    editor.chain().focus().deleteRange(range).run();
    run(editor);
  },
});

const embed = (id: string, label: string, keywords: string, types: RefType[], elements?: PickRequest['elements']): SlashItem => ({
  id,
  label,
  keywords,
  group: 'Model',
  run: (_editor, range, ask) => ask({ mode: 'embed', types, elements, range }),
});

const list = (id: DocList['type'], label: string): SlashItem => ({
  id,
  label,
  keywords: 'live list selection filter embed',
  group: 'Model',
  run: (_editor, range, ask) => ask({ mode: 'embed', list: id, range }),
});

export const SLASH_ITEMS: SlashItem[] = [
  block('text', 'Text', 'paragraph plain', (e) => e.chain().setParagraph().run()),
  block('h1', 'Heading 1', 'title h1 #', (e) => e.chain().setHeading({ level: 1 }).run(), '#'),
  block('h2', 'Heading 2', 'subtitle h2 ##', (e) => e.chain().setHeading({ level: 2 }).run(), '##'),
  block('h3', 'Heading 3', 'h3 ###', (e) => e.chain().setHeading({ level: 3 }).run(), '###'),
  block('bullets', 'Bullet list', 'unordered ul -', (e) => e.chain().toggleBulletList().run(), '-'),
  block('numbers', 'Numbered list', 'ordered ol 1.', (e) => e.chain().toggleOrderedList().run(), '1.'),
  block('tasks', 'Task list', 'todo checkbox []', (e) => e.chain().toggleTaskList().run(), '[]'),
  block('quote', 'Quote', 'blockquote >', (e) => e.chain().toggleBlockquote().run(), '>'),
  block('code', 'Code block', 'pre ```', (e) => e.chain().toggleCodeBlock().run(), '```'),
  block('divider', 'Divider', 'hr rule line ---', (e) => e.chain().setHorizontalRule().run(), '---'),
  block('table', 'Table', 'grid rows columns cells', (e) => e.chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()),
  embed('diagram', 'Diagram', 'drawing picture embed', ['diagram']),
  embed('flow', 'Flow', 'sequence steps scenario embed', ['flow']),
  embed('data', 'Data structure', 'fields schema payload json embed', ['element'], 'data'),
  embed('element', 'Element', 'service component card embed relation', ['element', 'relation'], 'other'),
  list('requirements', 'Requirements list'),
  list('decisions', 'Decisions list'),
  embed('requirement', 'Requirement', 'constraint rule embed', ['requirement']),
  embed('decision', 'Decision', 'question answer assumption adr embed', ['decision']),
  {
    id: 'link',
    label: 'Link to…',
    keywords: 'mention reference page document @',
    hint: '@',
    group: 'Model',
    run: (_editor, range, ask) => ask({ mode: 'link', range }),
  },
];

export function filterSlash(query: string): SlashItem[] {
  const q = query.trim();
  if (!q) return SLASH_ITEMS;
  return SLASH_ITEMS.map((item) => ({ item, score: item.id === q.toLowerCase() ? Infinity : fuzzyScore(q, `${item.label} ${item.keywords}`) }))
    .filter((x) => x.score >= 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.item);
}

// ─── The menu's state, read by the page ─────────────────────────────────────

export interface SlashState {
  open: boolean;
  items: SlashItem[];
  active: number;
  rect?: { left: number; top: number; bottom: number };
  choose?: (item: SlashItem) => void;
}

let state: SlashState = { open: false, items: [], active: 0 };
const listeners = new Set<() => void>();

export const slashStore = {
  get: () => state,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  set(next: Partial<SlashState>) {
    state = { ...state, ...next };
    for (const l of listeners) l();
  },
};

/** The slash menu and `@`, reporting pick requests to `ask`. */
export function pageCommands(ask: (request: PickRequest) => void) {
  const caret = (editor: Editor, pos: number) => {
    const c = editor.view.coordsAtPos(pos);
    return { x: c.left, y: c.bottom };
  };
  return Extension.create({
    name: 'pageCommands',
    // The bubble's link and source buttons, from the keyboard, over a selection. With a caret, ⌘K stays the
    // command palette (and `@` links).
    addKeyboardShortcuts() {
      const pick = (mode: 'link' | 'source') => () => {
        const { from, to, empty } = this.editor.state.selection;
        if (empty) return false;
        ask({ mode, range: { from, to }, at: caret(this.editor, from) });
        return true;
      };
      return { 'Mod-k': pick('link'), 'Mod-Shift-k': pick('source') };
    },
    addProseMirrorPlugins() {
      const editor = this.editor;
      return [
        Suggestion<SlashItem, SlashItem>({
          editor,
          char: '/',
          pluginKey: new PluginKey('slash'),
          // Not in code, and not in a table cell, which holds inline text only.
          allow: ({ state: s, range }) => {
            const $at = s.doc.resolve(range.from);
            return !$at.parent.type.spec.code && !($at.depth > 1 && /^table(Cell|Header)$/.test($at.node(-1).type.name));
          },
          items: ({ query }) => filterSlash(query),
          command: ({ editor: e, range, props }) => props.run(e, range, (request) => ask({ ...request, at: caret(e, range.from) })),
          render: () => ({
            onStart: (props) => {
              const r = props.clientRect?.();
              slashStore.set({ open: true, items: props.items, active: 0, rect: r ? { left: r.left, top: r.top, bottom: r.bottom } : undefined, choose: props.command });
            },
            onUpdate: (props) => {
              const r = props.clientRect?.();
              slashStore.set({ items: props.items, active: 0, rect: r ? { left: r.left, top: r.top, bottom: r.bottom } : undefined, choose: props.command });
            },
            onKeyDown: ({ event }) => {
              const s = slashStore.get();
              if (!s.open) return false;
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                const step = event.key === 'ArrowDown' ? 1 : -1;
                slashStore.set({ active: (s.active + step + s.items.length) % Math.max(1, s.items.length) });
                return true;
              }
              if (event.key === 'Enter' || event.key === 'Tab') {
                const item = s.items[s.active];
                if (item) s.choose?.(item);
                return !!item;
              }
              if (event.key === 'Escape') {
                slashStore.set({ open: false });
                return true;
              }
              return false;
            },
            onExit: () => slashStore.set({ open: false, items: [], choose: undefined }),
          }),
        }),
        // `@` at the start of a word opens the target picker instead of typing itself.
        new Plugin({
          key: new PluginKey('at-link'),
          props: {
            handleTextInput(view, from, to, text) {
              if (text !== '@' || view.state.doc.resolve(from).parent.type.spec.code) return false;
              const before = view.state.doc.textBetween(Math.max(0, from - 1), from, '\n', '\n');
              if (before && !/\s/.test(before)) return false;
              ask({ mode: 'link', range: { from, to }, at: caret(editor, from), typedAt: true });
              return true;
            },
          },
        }),
      ];
    },
  });
}
