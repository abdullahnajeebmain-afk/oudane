// FILE: oudane/app/api/whatsapp/test-send/route.js
//
// TEMPORARY — step 1 of WHATSAPP_SPEC.md section 13. It exists to prove the
// access token, the phone number id and the recipient whitelist all work
// before the webhook or the state machine is built. Delete it once the real
// webhook at app/api/whatsapp/route.js is in.
//
// Open in a browser:
//   http://localhost:3000/api/whatsapp/test-send?to=9876543210
//
// Or set WHATSAPP_TEST_RECIPIENT in .env.local and drop the ?to=.
//
// It also reports whether SUPABASE_SERVICE_ROLE_KEY works, so one click checks
// both files. That check never blocks the send.

import { sendText, toWaNumber } from '../../../../lib/whatsapp';
import { getSupabaseAdmin } from '../../../../lib/supabaseAdmin';

async function checkServiceRole() {
  try {
    // Any cheap read will do — this only proves the key is accepted.
    const { error } = await getSupabaseAdmin()
      .from('fragrances').select('id', { count: 'exact', head: true });
    if (error) return `failed: ${error.message}`;
    return 'ok';
  } catch (e) {
    return `failed: ${e.message}`;
  }
}

export async function GET(request) {
  // A send endpoint with no auth must never exist on a deployment — anyone
  // with the URL could burn the daily message allowance.
  if (process.env.NODE_ENV === 'production') {
    return Response.json({ error: 'Not available outside development.' }, { status: 404 });
  }

  const to = request.nextUrl.searchParams.get('to')
    || process.env.WHATSAPP_TEST_RECIPIENT;

  if (!to) {
    return Response.json({
      error: 'No recipient. Add ?to=9876543210 (your own whitelisted number), '
           + 'or set WHATSAPP_TEST_RECIPIENT in .env.local.',
    }, { status: 400 });
  }

  const serviceRole = await checkServiceRole();

  try {
    const result = await sendText(to, 'Hello from OUDANE.');
    return Response.json({
      ok: true,
      sent_to: toWaNumber(to),
      message_id: result?.messages?.[0]?.id ?? null,
      service_role_key: serviceRole,
    });
  } catch (e) {
    return Response.json({
      ok: false,
      error: e.message,
      service_role_key: serviceRole,
    }, { status: 500 });
  }
}
