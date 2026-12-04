import { describe, expect, it } from 'vitest';
import { markdownActionFor, markdownEdit, type MarkdownAction } from './markdownKeys';

/** Applies the edit for `action` to text marked with [ ] (selection) or | (caret), and marks the result the same way. */
function run(marked: string, action: MarkdownAction): string {
  const caret = marked.indexOf('|');
  let text: string;
  let start: number;
  let end: number;
  // Each string has one marker: cut it out where it is.
  if (caret >= 0) {
    text = marked.slice(0, caret) + marked.slice(caret + 1);
    start = end = caret;
  } else {
    start = marked.indexOf('[');
    const close = marked.indexOf(']');
    end = close - 1;
    text = marked.slice(0, start) + marked.slice(start + 1, close) + marked.slice(close + 1);
  }
  const e = markdownEdit(text, start, end, action);
  const out = text.slice(0, e.from) + e.insert + text.slice(e.to);
  if (e.selStart === e.selEnd) return `${out.slice(0, e.selStart)}|${out.slice(e.selStart)}`;
  return `${out.slice(0, e.selStart)}[${out.slice(e.selStart, e.selEnd)}]${out.slice(e.selEnd)}`;
}

const key = (k: Partial<KeyboardEvent>) => markdownActionFor({ key: '', code: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...k });

describe('markdown shortcut keys', () => {
  it('maps Ctrl or ⌘ with a letter or a Shift key to an action', () => {
    expect(key({ ctrlKey: true, key: 'b' })).toBe('bold');
    expect(key({ metaKey: true, key: 'I' })).toBe('italic');
    expect(key({ ctrlKey: true, key: 'e' })).toBe('code');
    expect(key({ ctrlKey: true, key: 'k' })).toBe('link');
    expect(key({ ctrlKey: true, shiftKey: true, code: 'KeyX', key: 'X' })).toBe('strike');
    expect(key({ ctrlKey: true, shiftKey: true, code: 'Digit8', key: '*' })).toBe('bullets');
    expect(key({ ctrlKey: true, shiftKey: true, code: 'Digit7', key: '&' })).toBe('numbers');
    expect(key({ ctrlKey: true, shiftKey: true, code: 'Period', key: '>' })).toBe('quote');
  });

  it('ignores plain keys, Alt combinations and the field’s own shortcuts', () => {
    expect(key({ key: 'b' })).toBeNull();
    expect(key({ ctrlKey: true, altKey: true, key: 'b' })).toBeNull();
    expect(key({ ctrlKey: true, metaKey: true, key: 'b' })).toBeNull();
    expect(key({ ctrlKey: true, key: 'z' })).toBeNull();
    expect(key({ ctrlKey: true, key: 'Enter' })).toBeNull();
    expect(key({ ctrlKey: true, shiftKey: true, code: 'KeyZ', key: 'Z' })).toBeNull();
  });
});

describe('markdown edits', () => {
  it('wraps a selection and keeps the words selected', () => {
    expect(run('a [word] b', 'bold')).toBe('a **[word]** b');
    expect(run('a [word] b', 'italic')).toBe('a _[word]_ b');
    expect(run('a [word] b', 'code')).toBe('a `[word]` b');
    expect(run('a [word] b', 'strike')).toBe('a ~~[word]~~ b');
  });

  it('leaves spaces at the edges of the selection outside the markers', () => {
    expect(run('a[ word ]b', 'bold')).toBe('a **[word]** b');
  });

  it('takes the markers off again, inside or around the selection', () => {
    expect(run('a **[word]** b', 'bold')).toBe('a [word] b');
    expect(run('a [**word**] b', 'bold')).toBe('a [word] b');
  });

  it('inserts an empty pair at the caret, and a second press takes it away', () => {
    expect(run('a |b', 'bold')).toBe('a **|**b');
    expect(run('a **|**b', 'bold')).toBe('a |b');
  });

  it('makes a link, selecting what to type next', () => {
    expect(run('see [the docs] here', 'link')).toBe('see [the docs]([url]) here');
    expect(run('a |', 'link')).toBe('a [[link text]](url)');
    expect(run('[https://example.test/x]', 'link')).toBe('[|](https://example.test/x)');
  });

  it('turns the selected lines into a list, and back', () => {
    expect(run('[one\ntwo]\nthree', 'bullets')).toBe('[- one\n- two]\nthree');
    expect(run('[- one\n- two]', 'bullets')).toBe('[one\ntwo]');
    expect(run('[one\n\ntwo]', 'numbers')).toBe('[1. one\n\n2. two]');
    expect(run('[- one\n- two]', 'numbers')).toBe('[1. one\n2. two]');
    expect(run('[one\ntwo]', 'quote')).toBe('[> one\n> two]');
  });

  it('acts on the caret’s whole line and keeps the caret on it', () => {
    expect(run('first\nsec|ond', 'bullets')).toBe('first\n- sec|ond');
    expect(run('first\n- sec|ond', 'bullets')).toBe('first\nsec|ond');
  });

  it('does not take the next line when the selection ends at its start', () => {
    expect(run('[one\n]two', 'quote')).toBe('[> one]\ntwo');
  });
});
