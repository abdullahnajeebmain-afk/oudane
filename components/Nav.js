// FILE: oudane/components/Nav.js
//
// Two layouts, one source of truth. Under 1120px this is the bottom tab bar a
// phone at the counter needs; at or above it, the sidebar. The items array is
// shared, so a new screen appears in both.
//
// Messages and Offers are owner-only screens, matching the RLS on their
// tables — hiding the tab is the courtesy, the policy is the control.
//
// The tab bar's height is --tabbar-h (globals.css). Sticky footers on the bill
// and offer screens sit on top of it using the same variable.

'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import {
  IconAccount, IconBill, IconInbox, IconMessage, IconMore, IconOffer, IconReservation, IconSales, IconStock,
} from './icons';

// The phone bar holds at most five tabs: Bill, Inbox, Inventory, Sales, More.
// Inbox earns its place because a customer waiting for staff costs a sale in
// minutes; reservations wait days, and the bill screen picks them up when the
// number is typed. More (app/more/page.js) holds Reservations and Account for
// everyone, plus Messages and Offers for the owner, and carries the open
// reservation count. The desktop sidebar lists every screen directly.
const ITEMS = [
  { href: '/',             label: 'Bill',         icon: IconBill },
  { href: '/inbox',        label: 'Inbox',        icon: IconInbox, count: 'inbox' },
  { href: '/inventory',    label: 'Inventory',    icon: IconStock },
  { href: '/sales',        label: 'Sales',        icon: IconSales, count: 'flags' },
  { href: '/reservations', label: 'Reservations', icon: IconReservation, count: 'reservations', desktopOnly: true },
  { href: '/messages',     label: 'Messages',     icon: IconMessage, ownerOnly: true, desktopOnly: true },
  { href: '/offers',       label: 'Offers',       icon: IconOffer, ownerOnly: true, desktopOnly: true },
  { href: '/account',      label: 'Account',      icon: IconAccount, desktopOnly: true },
  {
    href: '/more', label: 'More', icon: IconMore, count: 'reservations', phoneOnly: true,
    activeFor: ['/more', '/reservations', '/account', '/messages', '/offers'],
  },
];
const COUNT_LABEL = { inbox: 'waiting', flags: 'flagged', reservations: 'open reservations' };

// Who is signed in, remembered for the tab so the owner's tabs are right on
// first paint instead of reshuffling half a second in.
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

  // Counts that end in money: customers waiting for staff on WhatsApp,
  // reservations waiting to be collected, and for the owner, bills flagged for
  // review. Refreshed on every navigation and every 30 seconds, because a
  // waiting customer shouldn't depend on someone tapping a tab.
  // ponytail: polling three small queries; subscribe to realtime if 30s is too slow.
  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      const [inbox, res, flags] = await Promise.all([
        // Waiting means the customer spoke after staff last replied (migration 018).
        supabase.from('v_wa_inbox').select('id', { count: 'exact', head: true }).eq('awaiting_staff', true),
        // Rows are bottles; a reservation of three is one customer to serve.
        supabase.from('reservations').select('id,group_id').in('status', ['requested', 'confirmed']),
        who?.is_owner
          ? supabase.from('sale_flags').select('id', { count: 'exact', head: true }).is('resolved_at', null)
          : Promise.resolve({ count: 0 }),
      ]);
      const open = new Set((res.data || []).map((r) => r.group_id || r.id)).size;
      if (!cancelled) setCounts({ inbox: inbox.count || 0, reservations: open, flags: flags.count || 0 });
    };
    refresh();
    const t = setInterval(refresh, 30000);
    // Screens that change a count (a reply, Mark handled) ask for a refresh
    // rather than leaving the badge wrong for up to 30 seconds.
    window.addEventListener('oudane:counts', refresh);
    return () => { cancelled = true; clearInterval(t); window.removeEventListener('oudane:counts', refresh); };
  }, [path, who?.is_owner]);

  // Until the staff row loads, show the staff set rather than flashing a tab
  // away — a tab that appears and vanishes reads as a bug.
  const items = ITEMS.filter((it) => !it.ownerOnly || who?.is_owner);
  const phoneItems = items.filter((it) => !it.desktopOnly);
  const sideItems = items.filter((it) => !it.phoneOnly);

  // Nested routes (a future /sales/[id]) still light their parent tab.
  const isActive = (href) =>
    href === '/' ? path === '/' : path === href || path.startsWith(`${href}/`);

  const countOf = (it) => (it.count ? counts[it.count] || 0 : 0);
  const countLabel = (it) => COUNT_LABEL[it.count] || '';

  return (
    <>
      {/* ---------------- phone: bottom tab bar ------------------------- */}
      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-card pb-[env(safe-area-inset-bottom)] desk:hidden"
      >
        <div className="mx-auto flex max-w-md md:max-w-2xl">
          {phoneItems.map((it) => {
            const tab = it;
            const active = tab.activeFor ? tab.activeFor.some(isActive) : isActive(tab.href);
            const Icon = tab.icon;
            const n = countOf(it);
            return (
              <Link
                key={it.href}
                href={tab.href}
                aria-current={active ? 'page' : undefined}
                // Active is marked by a bar and weight as well as colour, so a
                // dim phone in daylight still shows where you are.
                className={`relative flex h-14 min-w-12 flex-auto flex-col items-center justify-center gap-0.5 px-1 text-caption transition-colors ${
                  active
                    ? 'font-semibold text-fg before:absolute before:inset-x-3 before:top-0 before:h-[3px] before:rounded-b-sm before:bg-brand'
                    : 'font-medium text-fg-muted hover:text-fg'
                }`}
              >
                {/* The active tab's icon sits on a butter pill as well as the bar,
                    so the current screen still reads at a glance on a dim phone. */}
                <span className={`relative rounded-full px-3 py-0.5 transition-colors ${active ? 'bg-brand-subtle ring-1 ring-inset ring-pressed' : ''}`}>
                  <Icon size={22} className={active ? 'text-brand-fg' : ''} />
                  {n > 0 && (
                    <span className="absolute -top-1 right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold leading-none text-on-primary tabular-nums">
                      {n}<span className="sr-only"> {countLabel(it)}</span>
                    </span>
                  )}
                </span>
                <span className="max-w-full truncate">{tab.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>

      {/* ---------------- desktop: sidebar ------------------------------ */}
      <nav
        aria-label="Main"
        className="hidden h-screen w-[220px] shrink-0 flex-col border-r border-border bg-card px-3 py-5 desk:flex"
      >
        <div className="mb-6 px-3 font-display text-title font-bold tracking-[-0.02em]">OUDANE</div>

        <div className="space-y-0.5">
          {sideItems.map((it) => {
            const active = isActive(it.href);
            const Icon = it.icon;
            const n = countOf(it);
            return (
              <Link
                key={it.href}
                href={it.href}
                aria-current={active ? 'page' : undefined}
                className={`flex h-10 items-center gap-3 rounded-control px-3 text-body-sm transition-colors ${
                  active ? 'bg-pressed font-semibold text-fg' : 'font-medium text-fg-secondary hover:bg-hover active:bg-pressed hover:text-fg'
                }`}
              >
                <Icon size={20} className={active ? 'text-brand-fg' : 'text-fg-muted'} />
                <span className="min-w-0 flex-1 truncate">{it.label}</span>
                {n > 0 && (
                  <span className="rounded-full bg-primary px-1.5 py-0.5 text-caption font-semibold leading-none text-on-primary tabular-nums">
                    {n}<span className="sr-only"> {countLabel(it)}</span>
                  </span>
                )}
              </Link>
            );
          })}
        </div>

        <div className="flex-1" />

        <div className="flex items-center gap-2 border-t border-border px-1 pt-3">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-subtle text-caption font-semibold uppercase text-fg-secondary">
            {(who?.name || '·').slice(0, 1)}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-body-sm font-medium">{who?.name || ' '}</span>
            <span className="block text-caption text-fg-muted">{who?.is_owner ? 'Owner' : who ? 'Staff' : ' '}</span>
          </span>
          <button
            onClick={() => supabase.auth.signOut()}
            className="h-8 rounded-control px-2 text-small font-medium text-fg-secondary transition-colors hover:bg-hover active:bg-pressed hover:text-fg"
          >
            Sign out
          </button>
        </div>
      </nav>
    </>
  );
}
