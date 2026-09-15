// FILE: oudane/components/icons.js
//
// The app's icon set: drawn here on a 24px grid, 1.75 stroke, round joins, in
// currentColor so an icon always takes its text colour. Inline SVG — no icon
// package, no network, nothing to load on a slow counter phone.
//
// Icons sit beside a text label, never instead of one (the tab bar keeps its
// words). Decorative by default: aria-hidden unless given a `title`.

function Svg({ size = 20, title, children, className = '', strokeWidth = 1.75 }) {
  return (
    <svg
      width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round"
      className={`shrink-0 ${className}`}
      aria-hidden={title ? undefined : true} role={title ? 'img' : undefined}
    >
      {title && <title>{title}</title>}
      {children}
    </svg>
  );
}

export const IconClose = (p) => <Svg {...p}><path d="M6 6l12 12M18 6L6 18" /></Svg>;
export const IconBack = (p) => <Svg {...p}><path d="M15 5l-7 7 7 7" /></Svg>;
export const IconChevron = (p) => <Svg {...p}><path d="M9 5l7 7-7 7" /></Svg>;
export const IconCheck = (p) => <Svg {...p}><path d="M5 12.5l4.5 4.5L19 7.5" /></Svg>;
export const IconPlus = (p) => <Svg {...p}><path d="M12 5v14M5 12h14" /></Svg>;
export const IconSearch = (p) => <Svg {...p}><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4 4" /></Svg>;

// Status
export const IconInfo = (p) => (
  <Svg {...p}><circle cx="12" cy="12" r="9" /><path d="M12 11v5.5M12 7.75v.01" /></Svg>
);
export const IconWarning = (p) => (
  <Svg {...p}><path d="M12 3.5L21.5 20h-19L12 3.5z" /><path d="M12 10v4.5M12 17.25v.01" /></Svg>
);
export const IconSuccess = (p) => (
  <Svg {...p}><circle cx="12" cy="12" r="9" /><path d="M8 12.5l2.75 2.75L16 10" /></Svg>
);

// Navigation
export const IconBill = (p) => (
  <Svg {...p}><path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3z" /><path d="M9 8h6M9 12h6" /></Svg>
);
export const IconStock = (p) => (
  <Svg {...p}><path d="M9 3h6v3l2.5 3v11a1 1 0 01-1 1h-9a1 1 0 01-1-1V9L9 6V3z" /><path d="M6.5 13h11" /></Svg>
);
export const IconSales = (p) => (
  <Svg {...p}><path d="M4 20h16" /><path d="M7 16v-5M12 16V6M17 16v-8" /></Svg>
);
export const IconReservation = (p) => (
  <Svg {...p}><rect x="3.5" y="5" width="17" height="15" rx="2" /><path d="M8 3v4M16 3v4M3.5 10h17" /><path d="M9 14.5l2 2 4-4" /></Svg>
);
export const IconMessage = (p) => (
  <Svg {...p}><path d="M4 5h16v11H9l-5 4V5z" /><path d="M8 9.5h8M8 12.5h5" /></Svg>
);
export const IconOffer = (p) => (
  <Svg {...p}><path d="M3.5 12.5V4.5h8l9 9-8 8-9-9z" /><circle cx="8" cy="9" r="1.5" /></Svg>
);
export const IconAccount = (p) => (
  <Svg {...p}><circle cx="12" cy="8.5" r="4" /><path d="M4.5 20.5c1.2-3.8 4.2-5.5 7.5-5.5s6.3 1.7 7.5 5.5" /></Svg>
);
export const IconInbox = (p) => (
  <Svg {...p}><path d="M4 13.5L6.5 5h11l2.5 8.5V19a1 1 0 01-1 1H5a1 1 0 01-1-1v-5.5z" /><path d="M4 13.5h4.5l1.5 2.5h4l1.5-2.5H20" /></Svg>
);
export const IconSend = (p) => (
  <Svg {...p}><path d="M4 12l16-8-6 16-2.5-6.5L4 12z" /><path d="M11.5 13.5L20 4" /></Svg>
);
export const IconPhone = (p) => (
  <Svg {...p}><path d="M5 4h3.5l1.5 4.5-2 1.25a11 11 0 006.25 6.25l1.25-2 4.5 1.5V19a1 1 0 01-1 1A16 16 0 014 5a1 1 0 011-1z" /></Svg>
);
export const IconMore = (p) => (
  <Svg {...p}><circle cx="6" cy="12" r="1.25" /><circle cx="12" cy="12" r="1.25" /><circle cx="18" cy="12" r="1.25" /></Svg>
);
