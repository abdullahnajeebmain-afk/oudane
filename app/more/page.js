// FILE: oudane/app/more/page.js
//
// The owner's fifth phone tab. The phone bar holds at most five, so the
// screens that don't fit — Account, Messages, Offers — are offered here as one
// grouped list, Account first. Staff never see this: their fifth tab opens
// Account directly, and the desktop sidebar lists every screen on its own.

'use client';

import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { List, ListRow, PageHeader } from '../../components/ui';
import { IconAccount, IconMessage, IconOffer } from '../../components/icons';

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

  return (
    <div className="desk:h-screen desk:overflow-y-auto desk:p-6">
      <div className="space-y-5 desk:mx-auto desk:max-w-3xl">
        <PageHeader title="More" />
        <List aria-label="More">
          <ListRow href="/account" leading={<IconAccount />} title="Account"
            subtitle={me?.name ? `Signed in as ${me.name}` : 'Sign out and staff'} />
          {me?.isOwner && (
            <>
              <ListRow href="/messages" leading={<IconMessage />} title="Messages" subtitle="Broadcasts to customers" />
              <ListRow href="/offers" leading={<IconOffer />} title="Offers" subtitle="Discounts and special prices" />
            </>
          )}
        </List>
      </div>
    </div>
  );
}
