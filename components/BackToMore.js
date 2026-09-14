// FILE: oudane/components/BackToMore.js
//
// On the owner's phone, Account, Messages and Offers are reached through the
// More menu, and the tab bar alone gives no way back to it. Staff reach Account
// straight from their tab, and the desktop sidebar lists every screen, so the
// button shows for neither.

import Link from 'next/link';

export default function BackToMore({ show }) {
  if (!show) return null;
  return (
    <Link
      href="/more"
      className="inline-flex h-12 items-center rounded-lg border border-line bg-surface px-4 text-[15px] font-medium text-text transition-colors hover:bg-surface-2 desk:hidden"
    >
      Back to More
    </Link>
  );
}
