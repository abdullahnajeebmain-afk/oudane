// FILE: oudane/components/Nav.js  — NEW FILE
//
// Four items, same for everyone. The role split lives inside the Sales screen
// instead: staff see recent bills read-only, the owner sees figures, full
// history and reversal. Messages returns here when broadcast is built.

'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

// Broadcast/Messages is deliberately absent until that screen is built.
const ITEMS = [
  { href: '/',          label: 'Bill' },
  { href: '/inventory', label: 'Inventory' },
  { href: '/sales',     label: 'Sales' },
  { href: '/more',      label: 'More' },
];

export default function Nav() {
  const path = usePathname();

  const items = ITEMS;

  return (
    <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface">
      <div
        className="mx-auto grid max-w-md md:max-w-2xl"
        style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
      >
        {items.map((it) => {
          const active = path === it.href;
          return (
            <Link
              key={it.href}
              href={it.href}
              className={`py-3 text-center text-[11px] ${
                active ? 'font-semibold text-accent-deep' : 'text-muted'
              }`}
            >
              {it.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
