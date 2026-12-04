import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installGlobalKeyboard, useEscapeFallback } from './keyboard';

function Fallback({ onEscape, enabled }: { onEscape: () => void; enabled: boolean }) {
  useEscapeFallback(onEscape, enabled);
  return <input aria-label="Field" />;
}

const esc = (target: EventTarget = document.body) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));

describe('useEscapeFallback', () => {
  installGlobalKeyboard();
  afterEach(() => document.body.replaceChildren());

  it('gets Esc when nothing is open, only while enabled', () => {
    const onEscape = vi.fn();
    const { rerender } = render(<Fallback onEscape={onEscape} enabled />);
    esc();
    expect(onEscape).toHaveBeenCalledTimes(1);
    rerender(<Fallback onEscape={onEscape} enabled={false} />);
    esc();
    expect(onEscape).toHaveBeenCalledTimes(1);
  });

  it('leaves Esc in a text field to the field', () => {
    const onEscape = vi.fn();
    const { getByLabelText } = render(<Fallback onEscape={onEscape} enabled />);
    esc(getByLabelText('Field'));
    expect(onEscape).not.toHaveBeenCalled();
  });
});
