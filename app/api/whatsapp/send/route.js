// FILE: oudane/app/api/whatsapp/send/route.js
//
// The one way the app sends a WhatsApp message. Everything staff-facing goes
// through here: the reservation follow-up, a confirmation, an inbox reply, a
// broadcast row.
//
// It exists because lib/whatsapp.js cannot run in the browser — it carries
// WHATSAPP_ACCESS_TOKEN, and shipping that to the client would hand anyone who
// opened devtools the ability to send from the shop's number.
//
// Every call must carry the caller's Supabase access token, and the caller must
// be a row in `staff`. Being merely signed in is not enough: without the staff
// check, any authenticated Supabase user could post here and send messages on
// the shop's line.

import { createClient } from '@supabase/supabase-js';
import { sendText, sendTemplate, toWaNumber } from '../../../../lib/whatsapp';
import { getSupabaseAdmin } from '../../../../lib/supabaseAdmin';
import { recordOutbound } from '../../../../lib/waBot';

async function callingStaff(request) {
  const header = request.headers.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return null;

  // Validated with the anon client on purpose — getUser() against the service
  // role key would not verify the token belongs to a real session.
  const anon = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
  const { data, error } = await anon.auth.getUser(token);
  if (error || !data?.user) return null;

  const { data: staff } = await getSupabaseAdmin()
    .from('staff').select('id,name,is_owner').eq('id', data.user.id).maybeSingle();
  return staff || null;
}

export async function POST(request) {
  const staff = await callingStaff(request);
  if (!staff) {
    return Response.json({ error: 'Not signed in as staff.' }, { status: 401 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Expected JSON.' }, { status: 400 });
  }

  const { to, text, template, variables, log = true } = body || {};
  if (!to) return Response.json({ error: 'No recipient.' }, { status: 400 });
  if (!text && !template) {
    return Response.json({ error: 'Send either text or template.' }, { status: 400 });
  }

  try {
    let result;
    let logBody;

    if (template) {
      // Body variables in order. Meta rejects a mismatch between the count here
      // and the {{n}} slots the template was approved with.
      const params = (variables || []).map((v) => ({ type: 'text', text: String(v) }));
      const components = params.length
        ? [{ type: 'body', parameters: params }]
        : undefined;
      result = await sendTemplate(to, template, 'en', components);
      // The approved wording lives at Meta, not here, so the thread records
      // which template went out plus the values it was filled with.
      logBody = `[template: ${template}]${params.length ? ' ' + params.map((p) => p.text).join(' · ') : ''}`;
    } else {
      result = await sendText(to, text);
      logBody = text;
    }

    // Best effort: a message that reached the customer must not be reported as
    // failed just because the thread copy did not save.
    if (log) {
      try {
        await recordOutbound(toWaNumber(to).slice(-10), logBody, result, { id: staff.id, name: staff.name });
      } catch (e) {
        console.error('[whatsapp] send succeeded but logging failed:', e?.message || e);
      }
    }

    return Response.json({
      ok: true,
      message_id: result?.messages?.[0]?.id ?? null,
      sent_by: staff.name || staff.id,
    });
  } catch (e) {
    // lib/whatsapp.js already names the failures worth naming — an expired
    // 24h token, a recipient off the test allow list, a closed window.
    return Response.json({ ok: false, error: e.message }, { status: 502 });
  }
}
