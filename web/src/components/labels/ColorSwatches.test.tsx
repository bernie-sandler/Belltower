import { LABEL_COLORS } from '@tt/shared';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ColorSwatches } from './ColorSwatches';

const hexField = () => screen.getByRole('textbox', { name: 'Color: hex or rgb' }) as HTMLInputElement;
const picker = () => screen.getByLabelText('Color: any color') as HTMLInputElement;

/** Holds the value like LabelsManager does, so the picker isn't snapped back between events. */
function Harness({ start, onChange }: { start: string; onChange: (hex: string, via: string) => void }) {
  const [value, setValue] = useState(start);
  return (
    <ColorSwatches
      value={value}
      label="Color"
      onChange={(hex, via) => {
        setValue(hex);
        onChange(hex, via);
      }}
    />
  );
}

describe('ColorSwatches', () => {
  it('marks the palette swatch for a palette color and leaves the picker unselected', () => {
    render(<ColorSwatches value={LABEL_COLORS[2].hex} onChange={() => {}} label="Color" />);
    expect(screen.getByRole('radio', { name: LABEL_COLORS[2].name }).getAttribute('aria-checked')).toBe('true');
    expect(picker().classList.contains('is-selected')).toBe(false);
  });

  it('shows an off-palette color as the picked custom color', () => {
    render(<ColorSwatches value="#123abc" onChange={() => {}} label="Color" />);
    expect(screen.queryByRole('radio', { checked: true })).toBeNull();
    expect(picker().classList.contains('is-selected')).toBe(true);
    expect(hexField().value).toBe('#123abc');
  });

  it('previews a complete typed color, lowercased, and picks it on Enter', () => {
    const onChange = vi.fn();
    render(<Harness start={LABEL_COLORS[0].hex} onChange={onChange} />);
    fireEvent.change(hexField(), { target: { value: '#AB12' } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(hexField(), { target: { value: '#AB12CD' } });
    expect(onChange).toHaveBeenLastCalledWith('#ab12cd', 'keyboard');
    fireEvent.change(hexField(), { target: { value: 'rgb(1, 2, 3)' } });
    fireEvent.keyDown(hexField(), { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith('#010203', 'pointer');
  });

  it('refuses text that is not a color', () => {
    const onChange = vi.fn();
    render(<ColorSwatches value={LABEL_COLORS[0].hex} onChange={onChange} label="Color" />);
    fireEvent.change(hexField(), { target: { value: 'teal' } });
    fireEvent.blur(hexField());
    expect(onChange).not.toHaveBeenCalled();
    expect(hexField().getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('Use #rrggbb or rgb(r, g, b).')).toBeTruthy();
  });

  it('previews while the picker moves and picks once a color is chosen', () => {
    const onChange = vi.fn();
    render(<Harness start={LABEL_COLORS[0].hex} onChange={onChange} />);
    fireEvent.input(picker(), { target: { value: '#00ff00' } });
    expect(onChange).toHaveBeenLastCalledWith('#00ff00', 'keyboard');
    picker().dispatchEvent(new Event('change'));
    expect(onChange).toHaveBeenLastCalledWith('#00ff00', 'pointer');
  });
});
