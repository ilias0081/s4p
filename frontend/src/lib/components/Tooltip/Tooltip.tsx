import { useId, type ReactNode } from 'react';

export function Tooltip({ text, children }: { text: string; children: (tooltipId: string) => ReactNode }) {
  const tooltipId = useId();

  return (
    <span className="group/tooltip relative inline-flex shrink-0">
      {children(tooltipId)}
      <span id={tooltipId} role="tooltip"
        className="pointer-events-none absolute right-0 bottom-full z-50 mb-2 w-max max-w-56 rounded-lg border border-white/15 bg-background p-2 text-xs opacity-0 group-hover/tooltip:opacity-100 group-focus-within/tooltip:opacity-100">
        {text}
      </span>
    </span>
  );
}
