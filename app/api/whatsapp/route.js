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

export async function POST(request) {
  let body = null;
  try {
    body = await request.json();
  } catch {
    // Meta always sends JSON. Anything else is noise, and a 200 stops it being
    // retried forever.
    return new Response('OK', { status: 200 });
  }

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
