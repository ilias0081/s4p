import type { ReactNode } from 'react';

type CollapsibleSectionProps = {
  title: string;
  initiallyOpen?: boolean;
  children: ReactNode;
};

export function CollapsibleSection({ title, initiallyOpen = false, children }: CollapsibleSectionProps) {
  return (
    <details open={initiallyOpen} className="group rounded-2xl border border-white/15 bg-white/5">
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-2xl px-4 py-3 font-semibold hover:bg-white/5 focus-visible:outline focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
        <span
          aria-hidden="true"
          className="h-2 w-2 shrink-0 rotate-45 border-b-2 border-r-2 border-current group-open:rotate-[225deg]"
        />
        {title}
      </summary>
      <div className="flex flex-col gap-3 p-4">{children}</div>
    </details>
  );
}
