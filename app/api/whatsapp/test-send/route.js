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

import { sendText, sendTemplate, toWaNumber } from '../../../../lib/whatsapp';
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

  // ?template=hello_world sends an approved template instead of free-form text.
  // Templates deliver outside the 24-hour window; plain text does not, and Meta
  // still answers a blocked text with ok:true and a message id, so this is the
  // only send that proves delivery before anyone has messaged the shop.
  const template = request.nextUrl.searchParams.get('template');

  try {
    const result = template
      ? await sendTemplate(to, template)
      : await sendText(to, 'Hello from OUDANE.');

    return Response.json({
      ok: true,
      mode: template ? `template:${template}` : 'text',
      sent_to: toWaNumber(to),
      message_id: result?.messages?.[0]?.id ?? null,
      accepted_not_delivered: template
        ? undefined
        : 'Plain text only reaches a phone inside the 24-hour window. If nothing '
          + 'arrives, message the test number from that phone first, or retry '
          + 'with ?template=hello_world.',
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
