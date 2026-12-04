// Markdown shortcuts for the text fields that take Markdown (descriptions, work-log notes,
// resolution notes, templates): Ctrl/⌘ + B bold, I italic, E code, K link, Shift+X strikethrough,
// Shift+8 bullets, Shift+7 numbers, Shift+. quote. Pressing one again on formatted text takes it off.
//
// The change goes in through execCommand('insertText') where the browser has it, so the field's own
// Ctrl+Z undoes a shortcut like any typing; elsewhere the value is set and an input event sent.

import type { KeyboardEvent as ReactKeyboardEvent } from 'react';

export type MarkdownAction = 'bold' | 'italic' | 'code' | 'strike' | 'link' | 'bullets' | 'numbers' | 'quote';

/** One replacement: text[from, to) becomes `insert`, then the selection is [selStart, selEnd). */
export interface Edit {
  from: number;
  to: number;
  insert: string;
  selStart: number;
  selEnd: number;
}

const WRAP: Partial<Record<MarkdownAction, string>> = { bold: '**', italic: '_', code: '`', strike: '~~' };

/** The action for a key press, or null. Needs Ctrl or ⌘ (not both, and not Alt). */
export function markdownActionFor(e: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>): MarkdownAction | null {
  if (e.ctrlKey === e.metaKey || e.altKey) return null;
  if (e.shiftKey) {
    if (e.code === 'KeyX') return 'strike';
    if (e.code === 'Digit8') return 'bullets';
    if (e.code === 'Digit7') return 'numbers';
    if (e.code === 'Period') return 'quote';
    return null;
  }
  switch (e.key.toLowerCase()) {
    case 'b':
      return 'bold';
    case 'i':
      return 'italic';
    case 'e':
      return 'code';
    case 'k':
      return 'link';
    default:
      return null;
  }
}

/** What `action` does to `text` with [start, end) selected. */
export function markdownEdit(text: string, start: number, end: number, action: MarkdownAction): Edit {
  const marker = WRAP[action];
  if (marker) return wrapEdit(text, start, end, marker);
  if (action === 'link') return linkEdit(text, start, end);
  return lineEdit(text, start, end, action as 'bullets' | 'numbers' | 'quote');
}

function wrapEdit(text: string, start: number, end: number, m: string): Edit {
  // Markdown ignores "** bold **": leave spaces at the edges of the selection outside the markers.
  while (start < end && /\s/.test(text[start]!)) start++;
  while (end > start && /\s/.test(text[end - 1]!)) end--;
  const sel = text.slice(start, end);
  const n = m.length;

  // Already wrapped, markers inside the selection: "**word**" selected.
  if (sel.length >= 2 * n && sel.startsWith(m) && sel.endsWith(m)) {
    const inner = sel.slice(n, sel.length - n);
    return { from: start, to: end, insert: inner, selStart: start, selEnd: start + inner.length };
  }
  // Already wrapped, markers just outside it (also an empty "**|**").
  if (text.slice(start - n, start) === m && text.slice(end, end + n) === m && start >= n) {
    return { from: start - n, to: end + n, insert: sel, selStart: start - n, selEnd: end - n };
  }
  return { from: start, to: end, insert: m + sel + m, selStart: start + n, selEnd: end + n };
}

function linkEdit(text: string, start: number, end: number): Edit {
  const sel = text.slice(start, end);
  if (/^https?:\/\/\S+$/i.test(sel)) {
    // A pasted address becomes the target; the caret waits for the words.
    return { from: start, to: end, insert: `[](${sel})`, selStart: start + 1, selEnd: start + 1 };
  }
  const words = sel || 'link text';
  const insert = `[${words}](url)`;
  if (!sel) return { from: start, to: end, insert, selStart: start + 1, selEnd: start + 1 + words.length };
  const urlAt = start + words.length + 3;
  return { from: start, to: end, insert, selStart: urlAt, selEnd: urlAt + 3 };
}

const PREFIX = {
  bullets: { test: /^- /, add: () => '- ' },
  numbers: { test: /^\d+\. /, add: (i: number) => `${i + 1}. ` },
  quote: { test: /^> ?/, add: () => '> ' },
} as const;

function lineEdit(text: string, start: number, end: number, action: keyof typeof PREFIX): Edit {
  // Whole lines from the one the selection starts on to the one it ends on (a selection ending at
  // the very start of a line doesn't take that line).
  const lastChar = end > start && text[end - 1] === '\n' ? end - 1 : end;
  const from = text.lastIndexOf('\n', start - 1) + 1;
  const nl = text.indexOf('\n', lastChar);
  const to = nl === -1 ? text.length : nl;
  const lines = text.slice(from, to).split('\n');
  const p = PREFIX[action];
  const filled = lines.filter((l) => l.trim() !== '');
  const remove = filled.length > 0 && filled.every((l) => p.test.test(l));

  let counter = 0;
  const out = lines.map((l) => {
    if (remove) return l.replace(p.test, '');
    if (l.trim() === '' && lines.length > 1) return l;
    // Switching list types replaces the other marker rather than stacking them.
    const bare = l.replace(/^(- |\d+\. )/, action === 'quote' ? '$1' : '');
    return p.add(counter++) + bare;
  });
  const insert = out.join('\n');
  if (start === end) {
    // Keep the caret on its line, moved with the line's start.
    const caret = Math.max(from, start + (out[0]!.length - lines[0]!.length));
    return { from, to, insert, selStart: caret, selEnd: caret };
  }
  return { from, to, insert, selStart: from, selEnd: from + insert.length };
}

/** Puts `edit` into the field the way typing would, so its own undo history keeps it. */
export function applyEdit(el: HTMLTextAreaElement, edit: Edit): void {
  el.focus();
  el.setSelectionRange(edit.from, edit.to);
  let done = false;
  try {
    // Deprecated but still the only way to edit a field that keeps the browser's undo history.
    done = typeof document.execCommand === 'function' && document.execCommand('insertText', false, edit.insert);
  } catch {
    done = false;
  }
  if (!done || el.value.slice(edit.from, edit.from + edit.insert.length) !== edit.insert) {
    const next = el.value.slice(0, edit.from) + edit.insert + el.value.slice(edit.to);
    // React tracks the value through the prototype's setter: set it there, then report the input.
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, next);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
  el.setSelectionRange(edit.selStart, edit.selEnd);
}

/** For a textarea's keydown: runs a Markdown shortcut and says whether it did. */
export function handleMarkdownKey(e: ReactKeyboardEvent<HTMLTextAreaElement>): boolean {
  if (e.nativeEvent.isComposing) return false;
  const action = markdownActionFor(e);
  if (!action) return false;
  const el = e.currentTarget;
  if (el.readOnly || el.disabled) return false;
  e.preventDefault();
  applyEdit(el, markdownEdit(el.value, el.selectionStart, el.selectionEnd, action));
  return true;
}

const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent);

/** The shortcuts, for a hint next to the field. */
export function markdownShortcutsHint(): string {
  const k = MAC ? '⌘' : 'Ctrl+';
  return [
    `${k}B bold`,
    `${k}I italic`,
    `${k}E code`,
    `${k}K link`,
    `${k}Shift+X strikethrough`,
    `${k}Shift+8 bullets`,
    `${k}Shift+7 numbered list`,
    `${k}Shift+. quote`,
  ].join(' · ');
}
