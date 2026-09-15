// FILE: oudane/app/api/whatsapp/broadcast/route.js
//
// Drains a broadcast: sends the next batch of pending recipients and writes
// each result back to its own row.
//
// Why a server route rather than a loop in the browser: a broadcast is spread
// over 2-3 days and must survive the tab closing, the laptop sleeping and the
// token expiring. All state lives in broadcast_recipients, so "resume" is just
// calling this again — there is nothing in memory to lose. The same endpoint a
// cron will call later is the one the screen calls now.
//
// Owner only. The send route's staff check is not enough here: Messages is an
// owner tab, and this can spend real money.

import { createClient } from '@supabase/supabase-js';
import { sendTemplate, toWaNumber } from '../../../../lib/whatsapp';
import { getSupabaseAdmin } from '../../../../lib/supabaseAdmin';
import { recordOutbound } from '../../../../lib/waBot';

// One call sends at most this many. Small enough to return before any
// serverless timeout, large enough that a 170-person list finishes in a
// handful of calls.
const BATCH = 20;

// Meta is fine with far more, but there is no prize for going fast and a burst
// from a new number is exactly what looks like spam.
const GAP_MS = 300;

// An expired token (code 190) fails every single row identically. Without this
// the first drain after a token expiry would march through the whole list
// marking 170 people permanently failed.
const MAX_CONSECUTIVE_FAILURES = 3;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function callingOwner(request) {
  const header = request.headers.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return null;

  const anon = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
  const { data, error } = await anon.auth.getUser(token);
  if (error || !data?.user) return null;

  const { data: staff } = await getSupabaseAdmin()
    .from('staff').select('id,name,is_owner').eq('id', data.user.id).maybeSingle();
  return staff?.is_owner ? staff : null;
}

export async function POST(request) {
  const owner = await callingOwner(request);
  if (!owner) {
    return Response.json({ error: 'Owner only.' }, { status: 401 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Expected JSON.' }, { status: 400 });
  }

  const broadcastId = body?.broadcast_id;
  if (!broadcastId) {
    return Response.json({ error: 'No broadcast_id.' }, { status: 400 });
  }

  const db = getSupabaseAdmin();

  // Read progress from the view, so the day's tally is counted from rows
  // rather than trusted from a column.
  const { data: b, error: bErr } = await db
    .from('v_broadcasts').select('*').eq('id', broadcastId).maybeSingle();
  if (bErr) return Response.json({ error: bErr.message }, { status: 500 });
  if (!b) return Response.json({ error: 'No such broadcast.' }, { status: 404 });

  if (b.status === 'paused' || b.status === 'cancelled') {
    return Response.json({ ok: true, stopped: b.status, sent: 0, failed: 0 });
  }

  // Meta allows an unverified number 250 unique recipients per 24 hours, and
  // daily_cap sits under that. Hitting it is normal for a big list, not an
  // error — the screen says "resume tomorrow".
  const room = Math.max(0, b.daily_cap - (b.sent_24h || 0));
  if (room === 0) {
    return Response.json({
      ok: true, capped: true, sent: 0, failed: 0,
      remaining: b.pending,
      message: `Daily cap of ${b.daily_cap} reached. Resume in 24 hours.`,
    });
  }

  const { data: queue, error: qErr } = await db
    .from('broadcast_recipients')
    .select('id,phone,variables,customer_id')
    .eq('broadcast_id', broadcastId)
    .eq('status', 'pending')
    .order('created_at')
    .limit(Math.min(BATCH, room));
  if (qErr) return Response.json({ error: qErr.message }, { status: 500 });

  if (!queue?.length) {
    await db.from('broadcasts')
      .update({ status: 'done', finished_at: new Date().toISOString() })
      .eq('id', broadcastId);
    return Response.json({ ok: true, done: true, sent: 0, failed: 0, remaining: 0 });
  }

  if (b.status !== 'sending') {
    await db.from('broadcasts')
      .update({ status: 'sending', started_at: b.started_at || new Date().toISOString() })
      .eq('id', broadcastId);
  }

  let sent = 0;
  let failed = 0;
  let consecutive = 0;
  let aborted = null;

  for (const r of queue) {
    try {
      const params = (r.variables || []).map((v) => ({ type: 'text', text: String(v) }));
      const components = params.length ? [{ type: 'body', parameters: params }] : undefined;

      const result = await sendTemplate(r.phone, b.template_name, b.template_lang, components);
      const waId = result?.messages?.[0]?.id ?? null;

      // The row is the receipt. Written before anything else so a crash on the
      // next line cannot cause a second send to the same person.
      await db.from('broadcast_recipients').update({
        status: 'sent',
        wa_message_id: waId,
        error: null,
        sent_at: new Date().toISOString(),
        attempts: 1,
      }).eq('id', r.id);

      sent += 1;
      consecutive = 0;

      // Best effort, exactly as the send route treats it: a message that
      // reached the customer must not be reported failed because the thread
      // copy did not save.
      try {
        const logBody = `[broadcast: ${b.template_name}]`
          + (params.length ? ' ' + params.map((p) => p.text).join(' · ') : '');
        await recordOutbound(toWaNumber(r.phone).slice(-10), logBody, result, { name: 'Broadcast' });
      } catch (e) {
        console.error('[broadcast] sent but not logged:', e?.message || e);
      }
    } catch (e) {
      const message = e?.message || 'send failed';
      await db.from('broadcast_recipients').update({
        status: 'failed',
        error: message,
        attempts: 1,
      }).eq('id', r.id);

      failed += 1;
      consecutive += 1;

      if (consecutive >= MAX_CONSECUTIVE_FAILURES) {
        // Something is wrong with the account, not with these recipients.
        // Pause so the rest of the list is still pending when it is fixed.
        aborted = message;
        await db.from('broadcasts').update({ status: 'paused' }).eq('id', broadcastId);
        break;
      }
    }

    if (GAP_MS) await sleep(GAP_MS);
  }

  const { data: after } = await db
    .from('v_broadcasts').select('pending,sent,failed,total,status')
    .eq('id', broadcastId).maybeSingle();

  if (!aborted && after && after.pending === 0) {
    await db.from('broadcasts')
      .update({ status: 'done', finished_at: new Date().toISOString() })
      .eq('id', broadcastId);
  }

  return Response.json({
    ok: true,
    sent,
    failed,
    aborted,
    remaining: after?.pending ?? null,
    progress: after ?? null,
    // The caller keeps calling while this is true. Resumable by construction:
    // if it stops here, the next call picks up the same pending rows.
    more: !aborted && (after?.pending ?? 0) > 0,
  });
}
