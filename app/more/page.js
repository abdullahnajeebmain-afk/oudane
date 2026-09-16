// FILE: oudane/app/more/page.js
//
// The fifth phone tab, for everyone. The phone bar holds five and Inbox took
// Reservations' place (components/Nav.js), so the screens that don't fit are
// offered here as one grouped list: Reservations and Account for all staff,
// Messages and Offers for the owner. The desktop sidebar lists every screen on
// its own and never shows this page's link.

'use client';

import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { Badge, List, ListRow, PageHeader } from '../../components/ui';
import { IconAccount, IconMessage, IconOffer, IconReservation } from '../../components/icons';

export default function MorePage() {
  const [me, setMe] = useState(null);
  const [open, setOpen] = useState(0);

  useEffect(() => {
    (async () => {
      const { data: sess } = await supabase.auth.getSession();
      const user = sess?.session?.user;
      if (!user) return;
      const [{ data: st }, { data: res }] = await Promise.all([
        supabase.from('staff').select('name,is_owner').eq('id', user.id).maybeSingle(),
        supabase.from('reservations').select('id,group_id').in('status', ['requested', 'confirmed']),
      ]);
      setMe({ name: st?.name, isOwner: !!st?.is_owner });
      setOpen(new Set((res || []).map((r) => r.group_id || r.id)).size);
    })();
  }, []);

  return (
    <div className="desk:h-screen desk:overflow-y-auto desk:p-6">
      <div className="space-y-5 desk:mx-auto desk:max-w-5xl desk:*:max-w-3xl">
        <PageHeader title="More" />
        <List aria-label="More">
          <ListRow href="/reservations" leading={<IconReservation />} title="Reservations"
            subtitle="Bottles customers asked to keep"
            trailing={open > 0 && <Badge tone="brand">{open} open</Badge>} />
          {me?.isOwner && (
            <>
              <ListRow href="/messages" leading={<IconMessage />} title="Messages" subtitle="Broadcasts to customers" />
              <ListRow href="/offers" leading={<IconOffer />} title="Offers" subtitle="Discounts and special prices" />
            </>
          )}
          <ListRow href="/account" leading={<IconAccount />} title="Account"
            subtitle={me?.name ? `Signed in as ${me.name}` : 'Sign out and staff'} />
        </List>
      </div>
    </div>
  );
}
