import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

const itemClasses = 'block w-full rounded-md px-3 py-2 text-left text-sm group-data-[size=small]/options-menu:px-2 group-data-[size=small]/options-menu:py-1 group-data-[size=small]/options-menu:text-xs group-data-[size=large]/options-menu:px-4 group-data-[size=large]/options-menu:py-2.5 group-data-[size=large]/options-menu:text-base';

const menuSizes = {
  small: { trigger: 'h-5 w-4', icon: 'size-3', panel: 'w-24 p-0.5' },
  medium: { trigger: 'size-9', icon: 'size-4', panel: 'w-36 p-1' },
  large: { trigger: 'size-11', icon: 'size-5', panel: 'w-44 p-1.5' },
};

export function OptionsMenu({ label, placement = 'below', size = 'medium', children }: {
  label: string;
  placement?: 'below' | 'right';
  size?: keyof typeof menuSizes;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  const position = placement === 'right' ? 'left-full top-0 ml-2' : 'right-0 top-full mt-1';
  const sizing = menuSizes[size];
  return (
    <div ref={containerRef} data-size={size} className="group/options-menu nodrag nopan relative shrink-0 text-left">
      <button ref={buttonRef} type="button" aria-label={label} aria-expanded={open}
        className={`flex items-center justify-center rounded-md hover:bg-white/10 ${sizing.trigger}`}
        onClick={() => setOpen((current) => !current)}>
        <svg aria-hidden="true" className={sizing.icon} viewBox="0 0 16 16" fill="currentColor">
          <circle cx="8" cy="3" r="1.3" /><circle cx="8" cy="8" r="1.3" /><circle cx="8" cy="13" r="1.3" />
        </svg>
      </button>
      {open && (
        <div className={`absolute z-50 rounded-lg border border-white/15 bg-[#1A1129] shadow-lg ${sizing.panel} ${position}`}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

export function OptionsMenuItem({ danger, ...props }: Omit<ComponentProps<'button'>, 'className' | 'type'> & {
  danger?: boolean;
}) {
  return (
    <button {...props} type="button"
      className={`${itemClasses} enabled:hover:bg-white/5 disabled:cursor-default disabled:opacity-40 ${danger ? 'text-red-400' : ''}`}
    />
  );
}

export function OptionsMenuLink(props: Omit<ComponentProps<typeof Link>, 'className'>) {
  return <Link {...props} className={`${itemClasses} hover:bg-white/5`} />;
}
