// FILE: oudane/app/more/page.js
//
// The owner's fifth phone tab. The phone bar holds at most five, so the
// screens that don't fit — Account, Messages, Offers — are offered here as a
// short menu, Account first. Staff never see this: their fifth tab opens Account
// directly, and the desktop sidebar lists both screens on its own.

'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';

export default function MorePage() {
  const [me, setMe] = useState(null);

  useEffect(() => {
    (async () => {
      const { data: sess } = await supabase.auth.getSession();
      const user = sess?.session?.user;
      if (!user) return;
      const { data: st } = await supabase
        .from('staff').select('name,is_owner').eq('id', user.id).maybeSingle();
      setMe({ name: st?.name, isOwner: !!st?.is_owner });
    })();
  }, []);

  const options = [
    {
      href: '/account', title: 'Account',
      sub: me?.name ? `Signed in as ${me.name} · staff logins and passwords` : 'Sign out, staff logins and passwords',
    },
    // Owner-only, like the Messages screen and its RLS.
    ...(me?.isOwner ? [
      { href: '/messages', title: 'Messages', sub: 'Broadcasts to your customers' },
      { href: '/offers', title: 'Offers', sub: 'Festival discounts, special prices, buy X get Y' },
    ] : []),
  ];

  return (
    <div className="desk:h-screen desk:overflow-y-auto desk:p-6">
      <div className="space-y-4 desk:max-w-xl">
        <h1 className="text-[22px] font-semibold tracking-tight desk:text-[23px] desk:tracking-[-0.02em]">
          More
        </h1>

        <nav aria-label="More" className="space-y-2">
          {options.map((o) => (
            <Link
              key={o.href} href={o.href}
              className="flex min-h-16 items-center justify-between gap-3 rounded-xl border border-line bg-surface p-4 transition-colors hover:bg-surface-2"
            >
              <span className="min-w-0">
                <span className="block text-[16px] font-semibold">{o.title}</span>
                <span className="block text-[13px] text-muted">{o.sub}</span>
              </span>
              <span className="shrink-0 text-[14px] font-medium">Open</span>
            </Link>
          ))}
        </nav>
      </div>
    </div>
  );
}
