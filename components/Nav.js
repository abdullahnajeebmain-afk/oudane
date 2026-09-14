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
//
// The tab bar's height is --tabbar-h (globals.css). The bill screen's pay panel
// sticks on top of it using the same variable, so change it there, not here.

'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';

// The phone bar holds at most five tabs. The owner has two screens past four —
// Account and Messages — so on the owner's phone the fifth tab is More, a menu
// offering both (app/more/page.js), lit while either is open. Staff have only
// Account, so their fifth tab opens it directly. The sidebar lists everything.
const ITEMS = [
  { href: '/',             label: 'Bill' },
  { href: '/inventory',    label: 'Inventory' },
  { href: '/sales',        label: 'Sales',        count: 'flags' },
  { href: '/reservations', label: 'Reservations', count: 'reservations' },
  { href: '/messages',     label: 'Messages',     ownerOnly: true, desktopOnly: true },
  { href: '/offers',       label: 'Offers',       ownerOnly: true, desktopOnly: true },
  {
    href: '/account', label: 'Account',
    ownerPhone: { href: '/more', label: 'More', activeFor: ['/more', '/account', '/messages', '/offers'] },
  },
];

// Who is signed in, remembered for the tab so the owner's Messages tab is there
// on first paint instead of pushing every other tab narrower half a second in.
const WHO_KEY = 'oudane.who';

export default function Nav() {
  const path = usePathname();
  const [who, setWho] = useState(null);
  const [counts, setCounts] = useState({});

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // getSession reads local storage, so the cached row can be trusted only
      // when it belongs to the user signed in right now.
      const { data: sess } = await supabase.auth.getSession();
      const uid = sess?.session?.user?.id;
      if (!uid) return;
      try {
        const cached = JSON.parse(sessionStorage.getItem(WHO_KEY) || 'null');
        if (cached?.id === uid && !cancelled) setWho(cached);
      } catch { /* storage blocked: fall through to the fetch */ }

      const { data: st } = await supabase
        .from('staff').select('id,name,is_owner').eq('id', uid).maybeSingle();
      if (cancelled) return;
      setWho(st || null);
      try { sessionStorage.setItem(WHO_KEY, JSON.stringify(st || null)); } catch {}
    })();
    return () => { cancelled = true; };
  }, []);

  // Counts that end in money: reservations waiting to be collected, and for the
  // owner, bills flagged for review. Refreshed on every navigation.
  // ponytail: refetch per navigation, two head-only counts; subscribe to
  // realtime if they ever need to move without a tap.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [res, flags] = await Promise.all([
        supabase.from('reservations').select('id', { count: 'exact', head: true })
          .in('status', ['requested', 'confirmed']),
        who?.is_owner
          ? supabase.from('sale_flags').select('id', { count: 'exact', head: true }).is('resolved_at', null)
          : Promise.resolve({ count: 0 }),
      ]);
      if (!cancelled) setCounts({ reservations: res.count || 0, flags: flags.count || 0 });
    })();
    return () => { cancelled = true; };
  }, [path, who?.is_owner]);

  // Until the staff row loads, show the staff set rather than flashing a tab
  // away — a tab that appears and vanishes reads as a bug.
  const items = ITEMS.filter((it) => !it.ownerOnly || who?.is_owner);

  // Nested routes (a future /sales/[id]) still light their parent tab.
  const isActive = (href) =>
    href === '/' ? path === '/' : path === href || path.startsWith(`${href}/`);

  const phoneItems = items.filter((it) => !it.desktopOnly);

  // ponytail: below 360px five tabs plus a count are tight, so the count hides
  // there and tabs may drop to 44px wide (360px+ phones and desktop keep both).
  const badge = (it, cls = '') => {
    const n = it.count ? counts[it.count] : 0;
    return n > 0 ? (
      <span className={`rounded-full bg-surface-2 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-text ${cls}`}>
        {n}
        <span className="sr-only">{it.count === 'flags' ? ' flagged' : ' open'}</span>
      </span>
    ) : null;
  };

  return (
    <>
      {/* ---------------- phone: bottom tab bar ------------------------- */}
      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] desk:hidden"
      >
        {/* Sized to content, then shared out, so a long label like
            "Reservations" takes the width it needs. */}
        <div className="mx-auto flex max-w-md md:max-w-2xl">
          {phoneItems.map((it) => {
            const tab = (who?.is_owner && it.ownerPhone) || it;
            const active = tab.activeFor ? tab.activeFor.some(isActive) : isActive(tab.href);
            return (
              <Link
                key={it.href}
                href={tab.href}
                aria-current={active ? 'page' : undefined}
                // The active tab is marked by shape, not only colour: brass and
                // grey are nearly the same darkness, and a dim phone in daylight
                // loses the difference.
                className={`relative flex h-12 min-w-12 max-[359px]:min-w-11 flex-auto items-center justify-center gap-1 px-0.5 text-[13px] leading-none transition-colors max-[359px]:text-[12px] ${
                  active
                    ? 'font-semibold text-text before:absolute before:inset-x-1.5 before:top-0 before:h-[3px] before:rounded-b-sm before:bg-text'
                    : 'font-medium text-muted'
                }`}
              >
                {tab.label}
                {badge(it, 'max-[359px]:hidden')}
              </Link>
            );
          })}
        </div>
      </nav>

      {/* ---------------- desktop: sidebar ------------------------------ */}
      <nav
        aria-label="Main"
        className="hidden h-screen w-[196px] shrink-0 flex-col border-r border-line bg-surface px-3.5 py-6 desk:flex"
      >
        <div className="mb-7 px-2.5 text-[20px] font-bold tracking-[-0.02em]">OUDANE</div>

        {items.map((it) => {
          const active = isActive(it.href);
          return (
            <Link
              key={it.href}
              href={it.href}
              aria-current={active ? 'page' : undefined}
              // Every item carries a border, transparent when inactive, so the
              // active one is not 2px taller and nothing below it jumps.
              className={`mb-1 flex items-center justify-between rounded-lg border px-3 py-2.5 text-[15px] transition-colors ${
                active
                  ? 'border-accent-line bg-accent-tint font-semibold text-accent-deep'
                  : 'border-transparent font-medium text-muted hover:bg-surface-2'
              }`}
            >
              {it.label}
              {badge(it)}
            </Link>
          );
        })}

        <div className="flex-1" />

        <div className="border-t border-line pt-3.5">
          <p className="mb-2 truncate px-1 text-[13px] font-medium">
            {who?.name || (who?.is_owner ? 'Owner' : ' ')}
          </p>
          <button
            onClick={() => supabase.auth.signOut()}
            className="h-10 w-full rounded-lg border border-line bg-surface text-[14px] font-medium transition-colors hover:bg-surface-2"
          >
            Sign out
          </button>
        </div>
      </nav>
    </>
  );
}
