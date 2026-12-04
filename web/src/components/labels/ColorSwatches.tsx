import { LABEL_COLORS } from '@tt/shared';
import { Check } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { cls } from '../../lib/cls';
import { parseColor } from '../../lib/colors';

interface Props {
  value: string;
  /**
   * `via` tells a deliberate pick (a tap or click on a swatch, Enter, a color chosen in the picker)
   * from a preview (arrowing through the palette, a color being dragged in the picker or typed).
   */
  onChange: (hex: string, via: 'pointer' | 'keyboard') => void;
  label: string;
}

const KEYS: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
/** Text that can't grow into another color: a full hex or a closed rgb(). */
const COMPLETE = /^(#?[0-9a-f]{6}|rgb\(.*\))$/i;

/**
 * The label palette as a radio group of swatches (one Tab stop, arrow keys move the selection like
 * native radio buttons), then any other color through a picker or a typed #hex / rgb().
 */
export function ColorSwatches({ value, onChange, label }: Props) {
  const groupRef = useRef<HTMLDivElement>(null);
  const pickerRef = useRef<HTMLInputElement>(null);
  const selectedIndex = LABEL_COLORS.findIndex((c) => c.hex === value);
  const tabIndexOf = (i: number) => (i === (selectedIndex >= 0 ? selectedIndex : 0) ? 0 : -1);
  const id = useId();
  const [draft, setDraft] = useState(value);
  const [invalid, setInvalid] = useState(false);

  // Follow picks from the swatches and the picker, but leave typed text that already means this color.
  useEffect(() => {
    setDraft((d) => (parseColor(d) === value ? d : value));
    setInvalid(false);
  }, [value]);

  // The picker's `change` (not React's onChange, which is `input`) fires once a color is chosen.
  const latest = useRef(onChange);
  latest.current = onChange;
  useEffect(() => {
    const el = pickerRef.current;
    if (!el) return;
    const chosen = () => latest.current(el.value.toLowerCase(), 'pointer');
    el.addEventListener('change', chosen);
    return () => el.removeEventListener('change', chosen);
  }, []);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const delta = KEYS[e.key];
    let next: number | null = null;
    if (delta !== undefined) {
      const from = selectedIndex >= 0 ? selectedIndex : 0;
      next = (from + delta + LABEL_COLORS.length) % LABEL_COLORS.length;
    } else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = LABEL_COLORS.length - 1;
    if (next === null) return;
    e.preventDefault();
    onChange(LABEL_COLORS[next]!.hex, 'keyboard');
    groupRef.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus();
  }

  function commit(text: string, via: 'pointer' | 'keyboard') {
    const c = parseColor(text);
    setInvalid(!c);
    if (!c) return;
    setDraft(c);
    onChange(c, via);
  }

  return (
    <div className="swatches-wrap">
      <div ref={groupRef} className="swatches" role="radiogroup" aria-label={label} onKeyDown={onKeyDown}>
        {LABEL_COLORS.map((c, i) => {
          const selected = value === c.hex;
          return (
            <button
              key={c.hex}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={c.name}
              title={c.name}
              tabIndex={tabIndexOf(i)}
              className={cls('swatch', selected && 'is-selected')}
              style={{ backgroundColor: c.hex }}
              onClick={() => onChange(c.hex, 'pointer')}
            >
              {selected && <Check size={14} aria-hidden />}
            </button>
          );
        })}
      </div>
      <div className="swatch-custom">
        <input
          ref={pickerRef}
          type="color"
          className={cls('swatch swatch-picker', selectedIndex < 0 && 'is-selected')}
          value={value}
          aria-label={`${label}: any color`}
          title="Any color"
          onChange={(e) => onChange(e.target.value.toLowerCase(), 'keyboard')}
        />
        <input
          id={`${id}-hex`}
          className="input swatch-hex"
          value={draft}
          spellCheck={false}
          autoComplete="off"
          aria-label={`${label}: hex or rgb`}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? `${id}-err` : undefined}
          onChange={(e) => {
            setDraft(e.target.value);
            // Live only once the text can't grow into another color ("#1d2" is on its way to "#1d2125").
            if (COMPLETE.test(e.target.value.trim())) commit(e.target.value, 'keyboard');
          }}
          onBlur={(e) => commit(e.target.value, 'keyboard')}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            // Enter picks the color; it doesn't submit the form around it.
            e.preventDefault();
            commit(e.currentTarget.value, 'pointer');
          }}
        />
        {invalid && (
          <span id={`${id}-err`} className="form-error small">
            Use #rrggbb or rgb(r, g, b).
          </span>
        )}
      </div>
    </div>
  );
}
