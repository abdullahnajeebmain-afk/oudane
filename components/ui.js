// FILE: oudane/components/ui.js
//
// The shared component set. Every screen builds from these instead of its own
// class strings — that is what keeps one control height, one selected style,
// one card and one status language across the app.
//
// Sizing rule: touch first. Phone controls are 48px; at the desktop breakpoint
// (`desk:`, mouse) they step down to 40px. Row-level actions are one size
// smaller. Only semantic tokens from globals.css are used here.

'use client';

import Link from 'next/link';
import { useEffect, useId, useRef } from 'react';
import {
  IconBack, IconChevron, IconClose, IconInfo, IconSuccess, IconWarning, IconCheck,
} from './icons';

const focusRing = 'outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-fg';

/* ------------------------------------------------------------------ Button */

const BUTTON_SIZE = {
  sm: 'h-10 px-3 text-body-sm desk:h-8',
  md: 'h-12 px-4 text-body desk:h-10 desk:text-body-sm',
  lg: 'h-14 px-5 text-body desk:h-12',
};

const BUTTON_TONE = {
  // The one primary action on a view. Ink, not brass: brass is the brand thread.
  primary: 'bg-primary text-on-primary hover:bg-primary-hover disabled:bg-subtle disabled:text-fg-muted',
  secondary: 'border border-border-input bg-card text-fg hover:bg-hover active:bg-pressed disabled:border-border disabled:text-fg-muted',
  quiet: 'text-fg-secondary hover:bg-hover active:bg-pressed hover:text-fg disabled:text-fg-muted',
  // Irreversible actions, and only at the moment of confirming them.
  destructive: 'bg-critical-solid text-on-primary hover:opacity-90 disabled:bg-subtle disabled:text-fg-muted',
  // Entry point to something destructive (opens a confirm), quieter than the confirm itself.
  'destructive-soft': 'border border-critical-border bg-card text-critical-fg hover:bg-critical-bg disabled:text-fg-muted',
};

export function Button({
  tone = 'secondary', size = 'md', block, icon: Icon, trailingIcon: Trailing,
  href, className = '', children, ...rest
}) {
  const cls = `inline-flex select-none items-center justify-center gap-2 rounded-control font-semibold transition-colors disabled:cursor-not-allowed ${focusRing} ${BUTTON_SIZE[size]} ${BUTTON_TONE[tone]} ${block ? 'w-full' : ''} ${className}`;
  const inner = (
    <>
      {Icon && <Icon size={size === 'sm' ? 16 : 18} />}
      {children && <span className="truncate">{children}</span>}
      {Trailing && <Trailing size={size === 'sm' ? 16 : 18} />}
    </>
  );
  return href
    ? <Link href={href} className={cls} {...rest}>{inner}</Link>
    : <button type="button" className={cls} {...rest}>{inner}</button>;
}

// Icon-only control. Always needs a label for screen readers.
export function IconButton({ icon: Icon, label, href, size = 'md', className = '', ...rest }) {
  const box = size === 'sm' ? 'h-10 w-10 desk:h-8 desk:w-8' : 'h-12 w-12 desk:h-10 desk:w-10';
  const cls = `inline-flex shrink-0 items-center justify-center rounded-control text-fg-secondary transition-colors hover:bg-hover active:bg-pressed hover:text-fg ${focusRing} ${box} ${className}`;
  return href
    ? <Link href={href} aria-label={label} className={cls} {...rest}><Icon size={22} /></Link>
    : <button type="button" aria-label={label} className={cls} {...rest}><Icon size={22} /></button>;
}

/* ------------------------------------------------------------- Page header */

// One row: back · title · actions. The only back pattern in the app.
// `back` is a route or a handler; `backPhoneOnly` hides it on desktop, where the
// sidebar already reaches every screen.
export function PageHeader({ title, back, backLabel = 'Back', backPhoneOnly, subtitle, actions }) {
  const backCls = `-ml-3 ${backPhoneOnly ? 'desk:hidden' : ''}`;
  return (
    <header className="flex min-h-12 items-center gap-1">
      {back && (
        typeof back === 'string'
          ? <IconButton icon={IconBack} label={backLabel} href={back} className={backCls} />
          : <IconButton icon={IconBack} label={backLabel} onClick={back} className={backCls} />
      )}
      <div className="min-w-0 flex-1">
        <h1 className="truncate font-display text-title font-semibold tracking-[-0.01em] desk:text-display desk:tracking-[-0.02em]">
          {title}
        </h1>
        {subtitle && <p className="truncate text-small text-fg-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </header>
  );
}

// A heading for a group of content inside a page. Sentence case, no eyebrows.
export function SectionHeader({ title, count, action }) {
  return (
    <div className="mb-2 flex min-h-8 items-end justify-between gap-3">
      <h2 className="text-body-sm font-semibold text-fg">
        {title}
        {count != null && <span className="ml-1.5 font-medium text-fg-muted tabular-nums">{count}</span>}
      </h2>
      {action}
    </div>
  );
}

/* -------------------------------------------------------------------- Card */

export function Card({ as: Tag = 'div', padded = true, className = '', children, ...rest }) {
  return (
    <Tag className={`rounded-card border border-border bg-card ${padded ? 'p-4' : ''} ${className}`} {...rest}>
      {children}
    </Tag>
  );
}

/* ------------------------------------------------------------ List and rows */

// A card of rows with dividers. Rows never become cards of their own.
export function List({ className = '', children, ...rest }) {
  return (
    <ul className={`divide-y divide-border overflow-hidden rounded-card border border-border bg-card ${className}`} {...rest}>
      {children}
    </ul>
  );
}

// A row that opens something shows a chevron; a static row does not.
export function ListRow({ title, subtitle, leading, trailing, href, onClick, selected, className = '' }) {
  const interactive = href || onClick;
  const body = (
    <>
      {leading && <span className="flex shrink-0 items-center text-fg-secondary">{leading}</span>}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body font-medium text-fg desk:text-body-sm">{title}</span>
        {subtitle && <span className="block truncate text-small text-fg-muted">{subtitle}</span>}
      </span>
      {trailing && <span className="flex shrink-0 items-center gap-2 text-right">{trailing}</span>}
      {interactive && <IconChevron size={18} className="text-fg-muted" />}
    </>
  );
  const cls = `flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left transition-colors desk:min-h-12 ${
    interactive ? `hover:bg-hover active:bg-pressed ${focusRing} focus-visible:-outline-offset-2` : ''
  } ${selected ? 'bg-pressed' : ''} ${className}`;
  return (
    <li>
      {href ? <Link href={href} className={cls}>{body}</Link>
        : onClick ? <button type="button" onClick={onClick} aria-current={selected || undefined} className={cls}>{body}</button>
        : <div className={cls}>{body}</div>}
    </li>
  );
}

/* ------------------------------------------------------------------ Badge */

const BADGE_TONE = {
  neutral: 'border-border bg-subtle text-fg-secondary',
  brand: 'border-brand/40 bg-brand-subtle text-brand-fg',
  success: 'border-success-border bg-success-bg text-success-fg',
  warning: 'border-warning-border bg-warning-bg text-warning-fg',
  critical: 'border-critical-border bg-critical-bg text-critical-fg',
  info: 'border-info-border bg-info-bg text-info-fg',
};

export function Badge({ tone = 'neutral', children, className = '' }) {
  return (
    <span className={`inline-flex h-6 shrink-0 items-center rounded-full border px-2 text-caption font-medium tabular-nums ${BADGE_TONE[tone]} ${className}`}>
      {children}
    </span>
  );
}

/* ----------------------------------------------------------------- Banner */

const BANNER = {
  info: ['border-info-border bg-info-bg', 'text-info-fg', IconInfo],
  success: ['border-success-border bg-success-bg', 'text-success-fg', IconSuccess],
  warning: ['border-warning-border bg-warning-bg', 'text-warning-fg', IconWarning],
  critical: ['border-critical-border bg-critical-bg', 'text-critical-fg', IconWarning],
};

// Page- or section-level message. Title says what happened; body says what to do.
export function Banner({ tone = 'info', title, children, action, className = '' }) {
  const [box, fg, Icon] = BANNER[tone];
  const live = tone === 'critical' ? 'alert' : 'status';
  return (
    <div role={live} className={`flex gap-3 rounded-card border p-3.5 ${box} ${className}`}>
      <Icon size={20} className={`mt-0.5 ${fg}`} />
      <div className="min-w-0 flex-1">
        {title && <p className={`text-body-sm font-semibold ${fg}`}>{title}</p>}
        {children && <div className="text-body-sm text-fg">{children}</div>}
        {action && <div className="mt-2.5">{action}</div>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ Empty state */

export function EmptyState({ title, children, action, className = '' }) {
  return (
    <div className={`flex flex-col items-center px-6 py-10 text-center ${className}`}>
      <p className="text-body font-semibold text-fg">{title}</p>
      {children && <p className="mt-1 max-w-sm text-body-sm text-fg-muted">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/* ------------------------------------------------------------ Form fields */

// Visible label above, help or error below. Placeholders are examples only.
export function Field({ label, help, error, optional, children, className = '' }) {
  const id = useId();
  const describedBy = error ? `${id}-error` : help ? `${id}-help` : undefined;
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 flex items-baseline justify-between gap-2 text-body-sm font-medium text-fg">
        <span>{label}</span>
        {optional && <span className="text-small font-normal text-fg-muted">Optional</span>}
      </label>
      {children({ id, 'aria-describedby': describedBy, 'aria-invalid': error ? true : undefined })}
      {error ? (
        <p id={`${id}-error`} className="mt-1.5 text-small text-critical-fg">{error}</p>
      ) : help ? (
        <p id={`${id}-help`} className="mt-1.5 text-small text-fg-muted">{help}</p>
      ) : null}
    </div>
  );
}

const inputBase = `w-full rounded-control border bg-card text-body text-fg placeholder:text-fg-muted transition-colors focus:border-brand-fg focus:outline-2 focus:outline-offset-0 focus:outline-brand/30 disabled:bg-subtle disabled:text-fg-muted`;

export function TextInput({ invalid, prefix, suffix, className = '', ...rest }) {
  const border = invalid || rest['aria-invalid'] ? 'border-critical-fg' : 'border-border-input';
  if (!prefix && !suffix) {
    return <input className={`${inputBase} ${border} h-12 px-3 desk:h-10 ${className}`} {...rest} />;
  }
  return (
    <div className={`flex h-12 items-center rounded-control border bg-card transition-colors focus-within:border-brand-fg focus-within:outline-2 focus-within:outline-brand/30 desk:h-10 ${border} ${className}`}>
      {prefix && <span className="pl-3 text-body text-fg-muted">{prefix}</span>}
      <input className="h-full min-w-0 flex-1 bg-transparent px-3 text-body text-fg tabular-nums outline-none placeholder:text-fg-muted" {...rest} />
      {suffix && <span className="pr-3 text-body text-fg-muted">{suffix}</span>}
    </div>
  );
}

export function Select({ className = '', children, ...rest }) {
  return (
    <select className={`${inputBase} border-border-input h-12 px-3 desk:h-10 ${className}`} {...rest}>
      {children}
    </select>
  );
}

export function TextArea({ className = '', ...rest }) {
  return <textarea className={`${inputBase} border-border-input min-h-24 px-3 py-2.5 ${className}`} {...rest} />;
}

/* --------------------------------------------------- Choices and switches */

// One selected style for every "pick one of these" in the app: brand edge,
// brand fill, a check. Never colour alone.
export function Choice({ selected, onClick, children, description, className = '', ...rest }) {
  return (
    <button
      type="button" aria-pressed={selected} onClick={onClick}
      className={`relative flex min-h-12 items-center gap-2 rounded-control border px-3 py-2 text-left transition-colors desk:min-h-10 ${focusRing} ${
        selected
          ? 'border-brand bg-pressed text-fg shadow-[inset_0_0_0_1px_var(--color-brand)]'
          : 'border-border-input bg-card text-fg hover:bg-hover active:bg-pressed'
      } disabled:cursor-not-allowed disabled:border-border disabled:bg-subtle disabled:text-fg-muted disabled:hover:bg-subtle ${className}`}
      {...rest}
    >
      <span className="min-w-0 flex-1">
        <span className="block text-body-sm font-semibold">{children}</span>
        {/* Secondary, not muted, grey: muted text falls under 4.5:1 on the selected yellow. */}
        {description && <span className={`block text-small ${selected ? 'text-fg-secondary' : 'text-fg-muted'}`}>{description}</span>}
      </span>
      {selected && <IconCheck size={18} className="text-brand-fg" />}
    </button>
  );
}

// Switching between views of the same list (Today / 7 days). Not for form input.
// tone 'butter' for page-level tabs; 'neutral' for a switch repeated inside
// rows (every bill line), so a sale doesn't fill with yellow tracks. Either way
// the chosen option carries the yellow and the others stay grey — colour marks
// what is selected, never what isn't.
export function Segmented({ options, value, onChange, className = '', label, tone = 'butter' }) {
  const track = tone === 'neutral' ? 'bg-subtle' : 'bg-brand-subtle ring-1 ring-inset ring-pressed';
  return (
    <div role="group" aria-label={label} className={`inline-flex h-12 rounded-control p-1 desk:h-10 ${track} ${className}`}>
      {options.map(([key, text]) => {
        const on = value === key;
        return (
          <button
            key={key} type="button" aria-pressed={on} onClick={() => onChange(key)}
            className={`flex-1 whitespace-nowrap rounded-[6px] px-3 text-body-sm transition-colors ${focusRing} ${
              on ? 'bg-pressed font-semibold text-fg shadow-[0_0_0_1px_var(--color-brand),0_1px_2px_rgb(28_25_23/0.08)]' : 'font-medium text-fg-secondary hover:bg-hover hover:text-fg active:bg-pressed'
            }`}
          >
            {text}
          </button>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ Stat */

// A labelled figure. Label above, value below, tabular digits.
export function Stat({ label, value, detail, emphasis }) {
  return (
    <div className="min-w-0">
      <p className="text-small font-medium text-fg-secondary">{label}</p>
      <p className={`mt-0.5 truncate font-display font-semibold tabular-nums tracking-[-0.01em] ${emphasis ? 'text-display' : 'text-title'}`}>
        {value}
      </p>
      {/* Wraps rather than truncates: the detail explains the figure, and a side panel narrows the card. */}
      {detail && <p className="text-small text-fg-muted tabular-nums">{detail}</p>}
    </div>
  );
}

/* ------------------------------------------------------------------ Sheet */

// Phone: bottom sheet. Desktop: centred dialog. Header with a close icon,
// scrolling body, optional sticky footer for the primary action.
export function Sheet({ title, onClose, footer, children, wide }) {
  const panel = useRef(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') closeRef.current(); };
    window.addEventListener('keydown', onKey);
    panel.current?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="fixed inset-0 z-40 flex items-end bg-fg/40 desk:items-center desk:justify-center" onClick={onClose}>
      <div
        ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className={`flex max-h-[90dvh] w-full flex-col rounded-t-card bg-card shadow-overlay outline-none desk:max-h-[85vh] desk:rounded-card ${wide ? 'desk:max-w-2xl' : 'desk:max-w-lg'}`}
      >
        <div className="flex items-center gap-2 border-b border-border py-2 pl-4 pr-2">
          <h2 className="min-w-0 flex-1 truncate text-title font-semibold">{title}</h2>
          <IconButton icon={IconClose} label="Close" onClick={onClose} />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">{children}</div>
        {footer && (
          <div className="border-t border-border px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">{footer}</div>
        )}
      </div>
    </div>
  );
}
