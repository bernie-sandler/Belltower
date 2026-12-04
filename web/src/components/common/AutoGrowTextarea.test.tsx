import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { AutoGrowTextarea } from './AutoGrowTextarea';

function Field({ markdown, onKeyDown }: { markdown: boolean; onKeyDown?: () => void }) {
  const [value, setValue] = useState('fix the fan');
  return <AutoGrowTextarea aria-label="Notes" markdown={markdown} value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={onKeyDown} />;
}

const field = () => screen.getByRole('textbox', { name: 'Notes' }) as HTMLTextAreaElement;

describe('AutoGrowTextarea Markdown shortcuts', () => {
  it('bolds the selection through the controlled value and keeps it selected', () => {
    const onKeyDown = vi.fn();
    render(<Field markdown onKeyDown={onKeyDown} />);
    field().setSelectionRange(8, 11);
    fireEvent.keyDown(field(), { key: 'b', code: 'KeyB', ctrlKey: true });
    expect(field().value).toBe('fix the **fan**');
    expect([field().selectionStart, field().selectionEnd]).toEqual([10, 13]);
    // The shortcut was used up; the field's own key handler didn't see it.
    expect(onKeyDown).not.toHaveBeenCalled();
  });

  it('passes other keys on, and does nothing without the markdown prop', () => {
    const onKeyDown = vi.fn();
    render(<Field markdown={false} onKeyDown={onKeyDown} />);
    field().setSelectionRange(0, 3);
    fireEvent.keyDown(field(), { key: 'b', code: 'KeyB', ctrlKey: true });
    expect(field().value).toBe('fix the fan');
    expect(onKeyDown).toHaveBeenCalledTimes(1);
  });
});
