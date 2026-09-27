// FILE: oudane/app/api/whatsapp/route.js
//
// The Meta webhook. WHATSAPP_SPEC.md section 5.
//
//   GET  — Meta's one-time verification handshake.
//   POST — every inbound message.
//
// The POST acknowledges first and does the work in after(). Meta retries if the
// response is slow, and the state machine makes several round trips to Supabase
// and one to the Graph API. Starting the work without awaiting it and returning
// does NOT survive on Vercel: the function is torn down once the response is
// sent, so the work is killed part-way and the customer silently gets nothing.
// It would test clean under next dev, because that process stays alive.

import { after } from 'next/server';
import { handleInbound } from '../../../lib/waBot';
import { getSupabaseAdmin } from '../../../lib/supabaseAdmin';

// The button flow is fast. Raise this when the Phase 2 classifier lands, since
// after() runs inside the route's budget.
export const maxDuration = 30;

export async function GET(request) {
  const p = request.nextUrl.searchParams;
  const expected = process.env.WHATSAPP_VERIFY_TOKEN;

  if (!expected) {
    // Fail closed. Without this a missing env var would make any token match.
    return new Response('Verify token not configured', { status: 500 });
  }

  if (p.get('hub.mode') === 'subscribe' && p.get('hub.verify_token') === expected) {
    // Meta wants the challenge back as plain text, not JSON.
    return new Response(p.get('hub.challenge') ?? '', {
      status: 200,
      headers: { 'Content-Type': 'text/plain' },
    });
  }

  return new Response('Forbidden', { status: 403 });
}

// One row per change in the payload — a message, a delivery receipt, or
// anything else Meta adds later. kind, phone and the message id are pulled out
// so a disputed line can be found without digging through JSON.
async function logWebhook(body) {
  const rows = [];
  for (const entry of body?.entry || []) {
    for (const change of entry?.changes || []) {
      const v = change?.value;
      if (!v) continue;
      const messages = v.messages || [];
      const statuses = v.statuses || [];
      if (messages.length) {
        messages.forEach((m) => rows.push({
          kind: 'message', phone: m.from ?? null, wa_message_id: m.id ?? null, payload: change,
        }));
      } else if (statuses.length) {
        statuses.forEach((s) => rows.push({
          kind: 'status', phone: s.recipient_id ?? null, wa_message_id: s.id ?? null, payload: change,
        }));
      } else {
        rows.push({ kind: null, phone: null, wa_message_id: null, payload: change });
      }
    }
  }
  if (!rows.length) return;

  try {
    const db = getSupabaseAdmin();
    await db.from('wa_webhook_log').insert(rows);
    // Rows are only useful while the thing being debugged is recent. No
    // scheduler on the free tier, so it happens here, rarely.
    if (Math.random() < 0.02) await db.rpc('purge_wa_webhook_log');
  } catch (e) {
    console.error('[whatsapp] webhook log failed:', e?.message || e);
  }
}

export async function POST(request) {
  let body = null;
  try {
    body = await request.json();
  } catch {
    // Meta always sends JSON. Anything else is noise, and a 200 stops it being
    // retried forever.
    return new Response('OK', { status: 200 });
  }

  // Keep what Meta actually sent, before the app's own reading of it
  // (migration 020). Logging must never stop a reply going out, so it runs in
  // after() and swallows its own errors.
  after(() => logWebhook(body));

  for (const entry of body?.entry || []) {
    for (const change of entry?.changes || []) {
      const value = change?.value;
      // statuses payloads are delivery receipts, not messages.
      if (!value?.messages?.length) continue;

      after(async () => {
        try {
          await handleInbound(value);
        } catch (e) {
          // Never rethrow here: the 200 has already gone, and an unhandled
          // rejection in after() tells Meta nothing while losing the log line.
          console.error('[whatsapp] handleInbound failed:', e?.message || e);
        }
      });
    }
  }

  return new Response('OK', { status: 200 });
}
