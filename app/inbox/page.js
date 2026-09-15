// FILE: oudane/app/inbox/page.js
//
// WhatsApp inbox (WHATSAPP_SPEC.md §9). The bot answers what it can; anything it
// can't — a request for a person, a photo, a fragrance it can't find — sets
// needs_attention and lands here first. While flagged the bot stays silent
// (lib/waBot.js), so staff own the chat until they press "Mark handled".
//
// The 24-hour rule is enforced in the UI, not just explained: outside the
// window Meta drops free text after reporting success, so the reply box is
// switched off rather than left to fail quietly.
//
// Every signed-in staff member can use it (wa_* policies allow all staff).
// Replies go through /api/whatsapp/send, which logs them into the thread.
//
// One layout, not two: on a phone the list and the thread take turns; on
// desktop they sit side by side.

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import {
  Badge, Banner, Button, EmptyState, IconButton, PageHeader, TextArea,
} from '../../components/ui';
import { IconBack, IconSend } from '../../components/icons';

// ponytail: polling, one list query and one thread query every 15s while the
// page is open. Switch to Supabase realtime if the shop's volume makes 15s feel
// slow or the queries add up.
const POLL_MS = 15000;

const phoneText = (p) => (p && p.length === 10 ? `+91 ${p.slice(0, 5)} ${p.slice(5)}` : p || '');
const clock = (d) => new Date(d).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const dayLabel = (d) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });

function ago(iso) {
  if (!iso) return '';
  const mins = Math.floor((Date.now() - new Date(iso)) / 60000);
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return dayLabel(iso);
}

const who = (c) => c.customer_name || phoneText(c.phone);

export default function InboxPage() {
  const [convs, setConvs] = useState([]);
  const [status, setStatus] = useState('loading');   // loading | ready | failed
  const [openId, setOpenId] = useState(null);

  const loadList = useCallback(async () => {
    const { data, error } = await supabase.from('v_wa_inbox').select('*');
    if (error) { setStatus((s) => (s === 'ready' ? s : 'failed')); return; }
    setConvs(data || []);
    setStatus('ready');
  }, []);

  useEffect(() => {
    loadList();
    const t = setInterval(loadList, POLL_MS);
    return () => clearInterval(t);
  }, [loadList]);

  const open = convs.find((c) => c.id === openId) || null;
  const waiting = convs.filter((c) => c.needs_attention).length;

  return (
    <div className="desk:flex desk:h-screen">
      {/* ---------------- conversation list ---------------- */}
      <section
        aria-label="Conversations"
        className={`${open ? 'hidden' : 'block'} desk:flex desk:w-[360px] desk:shrink-0 desk:flex-col desk:border-r desk:border-border desk:bg-card`}
      >
        <div className="desk:border-b desk:border-border desk:px-5 desk:py-4">
          <PageHeader title="Inbox" subtitle={waiting ? `${waiting} waiting for staff` : 'WhatsApp conversations'} />
        </div>

        <div className="mt-4 desk:mt-0 desk:min-h-0 desk:flex-1 desk:overflow-y-auto">
          {status === 'failed' && (
            <Banner tone="critical" title="Couldn’t load the inbox" action={<Button size="sm" onClick={loadList}>Retry</Button>} className="desk:m-4">
              Check the connection and try again.
            </Banner>
          )}
          {status === 'loading' && <p role="status" className="py-10 text-center text-body-sm text-fg-muted">Loading…</p>}
          {status === 'ready' && convs.length === 0 && (
            <EmptyState title="No conversations yet">
              When a customer messages the shop on WhatsApp, the chat appears here.
            </EmptyState>
          )}

          {convs.length > 0 && (
            <ul className="divide-y divide-border overflow-hidden rounded-card border border-border bg-card desk:rounded-none desk:border-0">
              {convs.map((c) => (
                <li key={c.id}>
                  <button
                    type="button" onClick={() => setOpenId(c.id)} aria-current={c.id === openId || undefined}
                    className={`flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-subtle focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand desk:px-5 ${
                      c.id === openId ? 'bg-subtle' : ''
                    }`}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline gap-2">
                        <span className={`min-w-0 flex-1 truncate text-body desk:text-body-sm ${c.needs_attention ? 'font-semibold' : 'font-medium'}`}>{who(c)}</span>
                        <span className="shrink-0 text-small tabular-nums text-fg-muted">{ago(c.last_inbound_at || c.last_outbound_at)}</span>
                      </span>
                      <span className="mt-0.5 block truncate text-small text-fg-muted">{c.last_message || 'No messages'}</span>
                      {(c.needs_attention || !c.window_open) && (
                        <span className="mt-1.5 flex flex-wrap gap-1.5">
                          {c.needs_attention && <Badge tone="warning">Waiting for staff</Badge>}
                          {!c.window_open && <Badge>Window closed</Badge>}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* ---------------- thread ---------------- */}
      <section aria-label="Conversation" className={`${open ? 'flex' : 'hidden'} min-h-[calc(100dvh-84px)] flex-col desk:flex desk:min-h-0 desk:min-w-0 desk:flex-1`}>
        {open
          ? <Thread key={open.id} conv={open} onBack={() => setOpenId(null)} onChanged={loadList} />
          : <div className="hidden flex-1 items-center justify-center desk:flex">
              <EmptyState title="Pick a conversation">Chats waiting for staff are at the top of the list.</EmptyState>
            </div>}
      </section>
    </div>
  );
}

/* ------------------------------------------------------------ thread ---- */

function Thread({ conv, onBack, onChanged }) {
  const [messages, setMessages] = useState([]);
  const [reservations, setReservations] = useState(0);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(null);   // 'send' | 'handled'
  const [err, setErr] = useState('');
  const endRef = useRef(null);

  const load = useCallback(async () => {
    const [mRes, rRes] = await Promise.all([
      supabase.from('wa_messages').select('id,direction,body,created_at')
        .eq('conversation_id', conv.id).order('created_at', { ascending: true }),
      supabase.from('reservations').select('id,group_id')
        .eq('phone', conv.phone).in('status', ['requested', 'confirmed']),
    ]);
    setMessages(mRes.data || []);
    setReservations(new Set((rRes.data || []).map((r) => r.group_id || r.id)).size);
  }, [conv.id, conv.phone]);

  useEffect(() => {
    load();
    const t = setInterval(load, POLL_MS);
    return () => clearInterval(t);
  }, [load]);

  // Newest at the bottom, like every chat app. Desktop scrolls the message pane;
  // on a phone the page scrolls, and the sticky reply box would cover the last
  // message if only the pane's end were brought into view — so go to the bottom.
  const count = messages.length;
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
    window.scrollTo(0, document.documentElement.scrollHeight);
  }, [count]);

  async function send() {
    const text = draft.trim();
    if (!text || busy || !conv.window_open) return;
    setBusy('send'); setErr('');
    try {
      const { data: sess } = await supabase.auth.getSession();
      const res = await fetch('/api/whatsapp/send', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${sess?.session?.access_token ?? ''}` },
        body: JSON.stringify({ to: conv.phone, text }),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok || out.ok === false) throw new Error(out.error || 'The message didn’t send.');
      setDraft('');
      await load();
      onChanged();
    } catch (e) {
      // The draft stays in the box so nothing typed is lost.
      setErr(/fetch|network/i.test(e.message) ? 'No internet connection. Your message is kept — try again.' : e.message);
    } finally {
      setBusy(null);
    }
  }

  async function markHandled() {
    setBusy('handled'); setErr('');
    const { data, error } = await supabase.from('wa_conversations')
      .update({ needs_attention: false }).eq('id', conv.id).select('id');
    setBusy(null);
    if (error || !data?.length) { setErr('Couldn’t mark it handled. Try again.'); return; }
    onChanged();
  }

  // A date line wherever the day changes.
  let lastDay = '';

  return (
    <>
      {/* Pinned on a phone: back, who this is and Mark handled stay in reach
          however far staff scroll, the same way the reply box stays at the
          bottom. On desktop the pane scrolls under it anyway. */}
      <header className="sticky top-0 z-10 -mx-4 -mt-5 flex min-h-14 items-center gap-2 border-b border-border bg-bg px-4 py-2 desk:static desk:mx-0 desk:mt-0 desk:min-h-[72px] desk:bg-card desk:px-5 desk:py-0">
        <IconButton icon={IconBack} label="Back to inbox" onClick={onBack} className="-ml-3 desk:hidden" />
        <div className="min-w-0 flex-1">
          <h1 className="truncate font-display text-title font-semibold">{who(conv)}</h1>
          <p className="truncate text-small tabular-nums text-fg-muted">
            {conv.customer_name ? phoneText(conv.phone) : 'Not a customer yet'}
            {!conv.window_open && ' · Window closed'}
          </p>
        </div>
        {conv.needs_attention && (
          <Button size="sm" tone="secondary" onClick={markHandled} disabled={busy === 'handled'}>
            {busy === 'handled' ? 'Saving…' : 'Mark handled'}
          </Button>
        )}
      </header>

      <div className="flex-1 space-y-2 py-4 desk:min-h-0 desk:overflow-y-auto desk:px-6">
        {reservations > 0 && (
          <div className="flex justify-center">
            <Button size="sm" tone="quiet" href="/reservations">
              {reservations} open reservation{reservations === 1 ? '' : 's'} · View
            </Button>
          </div>
        )}
        {conv.needs_attention && (
          <Banner tone="warning" title="Waiting for staff">The bot has stopped replying. Mark handled when you’re done and it takes over again.</Banner>
        )}

        {messages.length === 0 && <p className="py-10 text-center text-body-sm text-fg-muted">No messages yet.</p>}

        {messages.map((m) => {
          const day = dayLabel(m.created_at);
          const showDay = day !== lastDay;
          lastDay = day;
          const out = m.direction === 'out';
          const template = out && m.body?.startsWith('[template:');
          return (
            <div key={m.id}>
              {showDay && <p className="py-2 text-center text-caption font-medium text-fg-muted">{day}</p>}
              <div className={`flex ${out ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[80%] rounded-card px-3 py-2 desk:max-w-[65%] ${
                  out ? 'rounded-br-[4px] bg-primary text-on-primary' : 'rounded-bl-[4px] border border-border bg-card text-fg'
                }`}>
                  {template && <p className="mb-0.5 text-caption font-medium opacity-70">Template</p>}
                  <p className="whitespace-pre-wrap break-words text-body-sm">{template ? m.body.replace(/^\[template: ([^\]]+)\]\s*/, '$1 · ') : m.body}</p>
                  <p className={`mt-0.5 text-right text-caption tabular-nums ${out ? 'opacity-70' : 'text-fg-muted'}`}>{clock(m.created_at)}</p>
                </div>
              </div>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>

      {/* Composer. On a phone it sits on the tab bar, like the bill's pay panel. */}
      <div className="sticky bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom))] -mx-4 space-y-2 border-t border-border bg-card px-4 py-3 desk:static desk:mx-0 desk:px-6 desk:py-4">
        {err && <Banner tone="critical" title="Not sent">{err}</Banner>}
        {conv.window_open ? (
          <div className="flex items-end gap-2">
            <TextArea
              aria-label={`Reply to ${who(conv)}`} rows={1} value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                // Enter sends on a keyboard; on a phone Enter is a new line and the button sends.
                if (e.key === 'Enter' && !e.shiftKey && window.matchMedia('(min-width: 1120px)').matches) {
                  e.preventDefault(); send();
                }
              }}
              placeholder="Type a reply"
              className="min-h-12! flex-1 resize-none py-3 desk:min-h-10! desk:py-2"
            />
            <Button tone="primary" icon={IconSend} onClick={send} disabled={!draft.trim() || busy === 'send'}>
              {busy === 'send' ? 'Sending…' : 'Send'}
            </Button>
          </div>
        ) : (
          <Banner tone="info" title="Reply window closed">
            WhatsApp only allows a typed reply within 24 hours of the customer’s last message. It opens again when they write to the shop.
          </Banner>
        )}
      </div>
    </>
  );
}
