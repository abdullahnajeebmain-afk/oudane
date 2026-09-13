// FILE: oudane/components/Nav.js
//
// Two layouts, one source of truth. Under 1120px this is the bottom tab bar a
// phone at the counter needs; at or above it, the sidebar from the desktop
// mockups. The items array is shared, so a new screen appears in both.
//
// The role split lives inside the Sales screen: staff see recent bills
// read-only, the owner sees figures, full history and reversal. Messages is the
// one whole screen only the owner gets, matching the RLS on the broadcast
// tables — hiding the tab is the courtesy, the policy is the control.

'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';

const ITEMS = [
  { href: '/',             label: 'Bill' },
  { href: '/inventory',    label: 'Inventory' },
  { href: '/sales',        label: 'Sales' },
  { href: '/reservations', label: 'Reservations' },
  { href: '/messages',     label: 'Messages', ownerOnly: true },
  { href: '/more',         label: 'More' },
];

export default function Nav() {
  const path = usePathname();
  const [who, setWho] = useState(null);

  // Only the sidebar shows a name, but the fetch is cheap and runs once.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: auth } = await supabase.auth.getUser();
      if (!auth?.user || cancelled) return;
      const { data: st } = await supabase
        .from('staff').select('name,is_owner').eq('id', auth.user.id).maybeSingle();
      if (!cancelled) setWho(st || null);
    })();
    return () => { cancelled = true; };
  }, []);

  // Until the staff row loads, show the staff set rather than flashing a tab
  // away — a tab that appears and vanishes reads as a bug.
  const items = ITEMS.filter((it) => !it.ownerOnly || who?.is_owner);

  return (
    <>
      {/* ---------------- phone: bottom tab bar ------------------------- */}
      <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface desk:hidden">
        {/* Sized to content, then shared out: equal columns squeezed the owner's
            six tabs until "Reservations" ran into "Messages" at 375px. */}
        <div className="mx-auto flex max-w-md md:max-w-2xl">
          {items.map((it) => (
            <Link
              key={it.href}
              href={it.href}
              className={`flex-auto px-1 py-3 text-center text-[11px] ${
                path === it.href ? 'font-semibold text-accent-deep' : 'text-muted'
              }`}
            >
              {it.label}
            </Link>
          ))}
        </div>
      </nav>

      {/* ---------------- desktop: sidebar ------------------------------ */}
      <nav className="hidden h-screen w-[196px] shrink-0 flex-col border-r border-line bg-surface px-3.5 py-6 desk:flex">
        <div className="mb-7 px-2.5 text-[20px] font-bold tracking-[-0.02em]">OUDANE</div>

        {items.map((it) => {
          const active = path === it.href;
          return (
            <Link
              key={it.href}
              href={it.href}
              className={`mb-1 rounded-lg px-3 py-2.5 text-[15px] transition-colors ${
                active
                  ? 'border border-accent-line bg-accent-tint font-semibold text-accent-deep'
                  : 'font-medium text-muted hover:bg-surface-2'
              }`}
            >
              {it.label}
            </Link>
          );
        })}

        <div className="flex-1" />

        <div className="border-t border-line pt-3.5">
          <p className="px-3 text-[13px] font-medium">
            {who?.name || (who?.is_owner ? 'Owner' : ' ')}
          </p>
          <button
            onClick={() => supabase.auth.signOut()}
            className="px-3 pt-0.5 text-[12px] text-muted hover:text-text"
          >
            Sign out
          </button>
        </div>
      </nav>
    </>
  );
}
