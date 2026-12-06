import { useImperativeHandle, useLayoutEffect, useRef, type ComponentProps } from 'react';
import { handleMarkdownKey } from '../../lib/markdownKeys';

type Props = ComponentProps<'textarea'> & {
  value: string;
  /** Takes Markdown: Ctrl/⌘+B, I, E, K and the Shift list/quote shortcuts format the selection. */
  markdown?: boolean;
};

/** A textarea that grows with its content (height set through the CSSOM, so CSP-safe). */
export function AutoGrowTextarea({ ref, value, markdown, onKeyDown, ...rest }: Props) {
  const inner = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => inner.current as HTMLTextAreaElement, []);

  useLayoutEffect(() => {
    const el = inner.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [value]);

  return (
    <textarea
      ref={inner}
      value={value}
      {...rest}
      onKeyDown={(e) => {
        if (markdown && handleMarkdownKey(e)) return;
        onKeyDown?.(e);
      }}
    />
  );
}
