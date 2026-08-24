// FILE LOCATION: oudane/lib/supabase.js
// Create the "lib" folder yourself — it sits next to "app", not inside it.

import { createClient } from '@supabase/supabase-js';

export const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
);

// Default prices, used when a fragrance has no price_50 / price_100 of its own.
export const DEFAULT_PRICES = { 50: 650, 100: 950 };

export const SIZES = [50, 100];

// Indian mobile numbers: 10 digits starting 6-9. The database enforces this too.
export function cleanPhone(raw) {
  const digits = (raw || '').replace(/\D/g, '');
  return digits.slice(-10); // tolerates someone typing +91 or 0 in front
}

export function isValidPhone(phone) {
  return /^[6-9]\d{9}$/.test(phone);
}
