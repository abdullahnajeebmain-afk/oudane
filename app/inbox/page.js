// FILE: oudane/app/inbox/page.js
//
// WhatsApp inbox (WHATSAPP_SPEC.md §9). The bot answers what it can; anything it
// can't — a request for a person, a photo, a fragrance it can't find — sets
// needs_attention and lands here first. While flagged the bot stays silent
// (lib/waBot.js). It takes the chat back when staff press "Hand back to bot" —
// offered in the header and again beside the reply box the moment a reply is
// sent — or on its own once staff's last reply is over 24 hours old, so a
// forgotten button never silences a customer for good.
//
// "Waiting" is stricter than flagged (migration 018): a chat waits on staff
// only while the customer has the last word. After a staff reply it reads
// "Replied", sorts lower and drops out of the tab badge.
//
// The 24-hour rule is enforced in the UI, not just explained: outside the
// window Meta drops free text after reporting success, so the reply box is
// switched off and staff get the two things that still work — a call, and the
// approved reservation follow-up template when there is a reservation.
//
// Every signed-in staff member can use it (wa_* policies allow all staff).
// Replies go through /api/whatsapp/send, which logs them with the sender's name.
//
// One layout, not two: on a phone the list and the thread take turns; on
// desktop they sit side by side.

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import {
  Badge, Banner, Button, EmptyState, IconButton, PageHeader, TextArea,
} from '../../components/ui';
import { IconBack, IconClose, IconPhone, IconSend } from '../../components/icons';

// ponytail: polling, one list query and one thread query every 15s while the
// page is open. Switch to Supabase realtime if the shop's volume makes 15s feel
// slow or the queries add up.
const POLL_MS = 15000;

// Tapped into the reply box, never sent on their own — staff edit before
// sending. Placeholders, like the restock presets: the shop's real timings and
// address replace these at onboarding.
const QUICK_REPLIES = [
  ['Timings', 'We are open every day from 10 am to 9 pm.'],
  ['Location', 'We are on Station Road, next to the main market. Here is the map: '],
  ['Available', 'Yes, that is available. Would you like us to keep one aside for you?'],
  ['Kept ready', 'Done — it will be ready for you at the counter. Nothing to pay until you collect.'],
];

const phoneText = (p) => (p && p.length === 10 ? `+91 ${p.slice(0, 5)} ${p.slice(5)}` : p || '');
const clock = (d) => new Date(d).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const dayLabel = (d) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
const firstName = (n) => String(n || '').trim().split(/\s+/)[0] || 'there';
const andList = (parts) =>
  parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
const refreshCounts = () => window.dispatchEvent(new Event('oudane:counts'));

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
  const waiting = convs.filter((c) => c.awaiting_staff).length;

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
                    className={`flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-fg desk:px-5 ${
                      c.id === openId ? 'bg-pressed' : ''
                    }`}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline gap-2">
                        <span className={`min-w-0 flex-1 truncate text-body desk:text-body-sm ${c.awaiting_staff ? 'font-semibold' : 'font-medium'}`}>{who(c)}</span>
                        <span className="shrink-0 text-small tabular-nums text-fg-muted">{ago(c.last_inbound_at || c.last_outbound_at)}</span>
                      </span>
                      {/* What the customer said — the bot's last menu tells staff nothing. */}
                      <span className={`mt-0.5 block truncate text-small ${c.awaiting_staff ? 'text-fg' : 'text-fg-muted'}`}>
                        {c.last_customer_message || c.last_message || 'No messages'}
                      </span>
                      {(c.needs_attention || !c.window_open) && (
                        <span className="mt-1.5 flex flex-wrap gap-1.5">
                          {c.awaiting_staff && <Badge tone="warning">Waiting for staff</Badge>}
                          {c.needs_attention && !c.awaiting_staff && <Badge tone="info">Replied</Badge>}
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
          ? <Thread key={open.id} conv={open} onBack={() => setOpenId(null)} onChanged={() => { loadList(); refreshCounts(); }} />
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
  const [resv, setResv] = useState([]);          // open reservation rows for this number
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(null);        // 'send' | 'handled' | 'followup'
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [confirmFollowup, setConfirmFollowup] = useState(false);
  // Set after a staff reply so the hand-back offer appears where the reply was
  // typed. Staff who replied and walked away used to leave the bot muted until
  // the 24-hour release, with the customer talking to nobody.
  const [justReplied, setJustReplied] = useState(false);
  // Dismissing the reservation notice is the "seen it" signal, remembered for
  // this tab only — the next shift opening the chat sees the reservation again.
  const seenKey = `oudane.resvSeen.${conv.id}`;
  const [resvSeen, setResvSeen] = useState(false);
  useEffect(() => {
    try { setResvSeen(sessionStorage.getItem(seenKey) === '1'); } catch { setResvSeen(false); }
  }, [seenKey]);
  const dismissResv = () => {
    setResvSeen(true);
    try { sessionStorage.setItem(seenKey, '1'); } catch {}
  };
  const endRef = useRef(null);
  const boxRef = useRef(null);
  // The notice sticks directly under the header, so it has to know how tall the
  // header actually is — a name that wraps makes it taller.
  const headRef = useRef(null);
  const [headH, setHeadH] = useState(60);
  useEffect(() => {
    const measure = () => setHeadH(Math.round(headRef.current?.getBoundingClientRect().height || 60));
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [conv.id]);

  const load = useCallback(async () => {
    const [mRes, rRes] = await Promise.all([
      supabase.from('wa_messages').select('id,direction,body,created_at,sent_by_name')
        .eq('conversation_id', conv.id).order('created_at', { ascending: true }),
      supabase.from('v_reservations').select('id,group_key,fragrance_name,size_ml,customer_name')
        .eq('phone', conv.phone).in('status', ['requested', 'confirmed']),
    ]);
    setMessages(mRes.data || []);
    setResv(rRes.data || []);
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

  // The reply box grows with what is typed, up to about six lines.
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [draft]);

  async function post(payload) {
    const { data: sess } = await supabase.auth.getSession();
    const res = await fetch('/api/whatsapp/send', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${sess?.session?.access_token ?? ''}` },
      body: JSON.stringify({ to: conv.phone, ...payload }),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok || out.ok === false) throw new Error(out.error || 'The message didn’t send.');
  }

  const plain = (e) => (/fetch|network/i.test(e.message) ? 'No internet connection. Nothing was sent — try again.' : e.message);

  async function send() {
    const text = draft.trim();
    if (!text || busy || !conv.window_open) return;
    setBusy('send'); setErr(''); setNote('');
    try {
      await post({ text });
      setDraft('');
      setJustReplied(true);
      await load();
      onChanged();
    } catch (e) {
      // The draft stays in the box so nothing typed is lost.
      setErr(plain(e));
    } finally {
      setBusy(null);
    }
  }

  async function sendFollowup() {
    setBusy('followup'); setErr(''); setNote('');
    try {
      // Same approved template and variables the Reservations screen uses.
      await post({
        template: 'reservation_followup',
        variables: [
          firstName(resv[0]?.customer_name || conv.customer_name),
          andList([...new Set(resv.map((r) => r.fragrance_name))]),
          andList([...new Set(resv.map((r) => `${r.size_ml}ml`))]),
        ],
      });
      setConfirmFollowup(false);
      setNote('Follow-up sent.');
      await load();
      onChanged();
    } catch (e) {
      setErr(plain(e));
    } finally {
      setBusy(null);
    }
  }

  async function markHandled() {
    setBusy('handled'); setErr(''); setNote('');
    const { data, error } = await supabase.from('wa_conversations')
      .update({ needs_attention: false }).eq('id', conv.id).select('id');
    setBusy(null);
    if (error || !data?.length) { setErr('Couldn’t mark it handled. Try again.'); return; }
    onChanged();
  }

  const groups = [...new Set(resv.map((r) => r.group_key))];
  const billLink = `/?${new URLSearchParams({ reservations: resv.map((r) => r.id).join(','), phone: conv.phone })}`;

  // A date line wherever the day changes.
  let lastDay = '';

  return (
    <>
      {/* Pinned on a phone: back, who this is, call and Mark handled stay in
          reach however far staff scroll, the same way the reply box stays at
          the bottom. On desktop the pane scrolls under it anyway. */}
      <header ref={headRef} className="sticky top-0 z-10 -mx-4 -mt-5 flex min-h-14 items-center gap-1 border-b border-border bg-bg px-4 py-2 desk:static desk:mx-0 desk:mt-0 desk:min-h-[72px] desk:bg-card desk:px-5 desk:py-0">
        <IconButton icon={IconBack} label="Back to inbox" onClick={onBack} className="-ml-3 desk:hidden" />
        <div className="min-w-0 flex-1">
          <h1 className="truncate font-display text-title font-semibold">{who(conv)}</h1>
          <p className="truncate text-small tabular-nums text-fg-muted">
            {conv.customer_name ? phoneText(conv.phone) : 'Not a customer yet'}
            {!conv.window_open && ' · Window closed'}
          </p>
        </div>
        <a
          href={`tel:+91${conv.phone}`} aria-label={`Call ${who(conv)}`}
          className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-control text-fg-secondary transition-colors hover:bg-hover active:bg-pressed hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-fg desk:h-10 desk:w-10"
        >
          <IconPhone size={22} />
        </a>
        {conv.needs_attention && (
          <Button size="sm" tone="secondary" onClick={markHandled} disabled={busy === 'handled'}>
            {busy === 'handled' ? 'Saving…' : <>Hand back<span className="hidden desk:inline">&nbsp;to bot</span></>}
          </Button>
        )}
      </header>

      {/* Pinned under the contact header rather than floated at the top of the
          thread: a reservation is why staff opened the chat, and it used to
          scroll out of sight as soon as the conversation got long. It stays
          until someone dismisses it — that is the "seen it" signal. */}
      {groups.length > 0 && !resvSeen && (
        <div
          style={{ top: headH }}
          className="sticky z-[9] -mx-4 flex flex-wrap items-center gap-2 border-b border-brand/30 bg-brand-subtle px-4 py-2 desk:static desk:mx-0 desk:px-6 desk:py-2.5"
        >
          <p className="min-w-0 flex-1 text-small text-fg">
            <span className="font-semibold">Reserved:</span>{' '}
            {resv.map((r) => `${r.fragrance_name} ${r.size_ml} ml`).join(', ')}
          </p>
          <span className="flex shrink-0 items-center gap-1">
            <Button size="sm" tone="quiet" href={`/reservations?open=${groups[0]}`}>View</Button>
            <Button size="sm" tone="secondary" href={billLink}>Bill it now</Button>
            <IconButton size="sm" icon={IconClose} label="Dismiss reservation notice" onClick={dismissResv} />
          </span>
        </div>
      )}

      <div className="-mx-4 flex-1 space-y-1 bg-subtle/45 px-4 py-4 desk:mx-0 desk:min-h-0 desk:overflow-y-auto desk:px-6">
        {conv.needs_attention && (
          <p className="mx-auto mb-2 w-fit rounded-full bg-warning-bg px-3 py-1 text-caption font-medium text-warning-fg">
            {conv.awaiting_staff ? 'Bot paused — waiting for a person' : 'Bot paused — hand back when you’re done'}
          </p>
        )}

        {messages.length === 0 && <p className="py-10 text-center text-body-sm text-fg-muted">No messages yet.</p>}

        {messages.map((m, i) => {
          const day = dayLabel(m.created_at);
          const showDay = day !== lastDay;
          lastDay = day;
          const out = m.direction === 'out';
          const sender = out ? (m.sent_by_name || 'Bot') : null;
          const template = out && m.body?.startsWith('[template:');
          // Messages from the same sender within five minutes read as one turn:
          // the name once, tight spacing, and only the last keeps its tail.
          const near = (a, b) => a && b && Math.abs(new Date(a.created_at) - new Date(b.created_at)) < 5 * 60000;
          const same = (o) => o && o.direction === m.direction && (o.sent_by_name || 'Bot') === (m.sent_by_name || 'Bot');
          const prev = messages[i - 1];
          const next = messages[i + 1];
          const grouped = !showDay && same(prev) && near(prev, m);
          const last = !(same(next) && near(next, m) && dayLabel(next.created_at) === day);

          return (
            <div key={m.id}>
              {showDay && (
                <p className="mx-auto my-3 w-fit rounded-full bg-card px-3 py-1 text-caption font-medium text-fg-muted shadow-[0_1px_2px_rgb(28_25_23/0.06)]">{day}</p>
              )}
              <div className={`flex ${out ? 'justify-end' : 'justify-start'} ${grouped ? 'mt-0.5' : 'mt-2.5'}`}>
                <div className={`max-w-[85%] rounded-[16px] px-3 py-2 shadow-[0_1px_2px_rgb(28_25_23/0.07)] desk:max-w-[62%] ${
                  out
                    ? `bg-pressed ${last ? 'rounded-br-[5px]' : ''}`
                    : `border border-border bg-card ${last ? 'rounded-bl-[5px]' : ''}`
                }`}>
                  {/* Who sent it: the bot, a broadcast, or the person at the counter. */}
                  {out && !grouped && (
                    <p className={`mb-0.5 text-caption font-semibold ${m.sent_by_name ? 'text-brand-fg' : 'text-fg-muted'}`}>
                      {sender}{template ? ' · approved template' : ''}
                    </p>
                  )}
                  <p className="whitespace-pre-wrap break-words text-body-sm leading-relaxed text-fg">
                    {template ? m.body.replace(/^\[template: ([^\]]+)\]\s*/, '$1 · ') : m.body}
                    {/* The time rides the last line, the way every messaging app does it. */}
                    <span className="float-right ml-3 translate-y-1 text-caption tabular-nums text-fg-muted">{clock(m.created_at)}</span>
                  </p>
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
        {note && <Banner tone="success" title={note} />}

        {justReplied && conv.needs_attention && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-control bg-subtle px-3 py-2">
            <p className="min-w-0 text-small text-fg-secondary">Sent. The bot stays quiet until you hand the chat back.</p>
            <Button size="sm" onClick={markHandled} disabled={busy === 'handled'}>
              {busy === 'handled' ? 'Saving…' : 'Hand back to bot'}
            </Button>
          </div>
        )}

        {conv.window_open ? (
          <>
            <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-0.5">
              {QUICK_REPLIES.map(([label, text]) => (
                <button
                  key={label} type="button"
                  onClick={() => { setDraft((d) => (d.trim() ? `${d.trim()} ${text}` : text)); boxRef.current?.focus(); }}
                  className="h-8 shrink-0 rounded-full border border-border-input bg-card px-3 text-small font-medium text-fg-secondary transition-colors hover:bg-hover active:bg-pressed hover:text-fg"
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex items-end gap-2">
              <TextArea
                ref={boxRef}
                aria-label={`Reply to ${who(conv)}`} rows={1} value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  // Enter sends wherever there is a real keyboard — a laptop, or a
                  // phone with one attached — not on a touch keyboard, where Enter
                  // is a new line and the button is right there. Shift+Enter is
                  // always a new line.
                  if (e.key === 'Enter' && !e.shiftKey && window.matchMedia('(pointer: fine)').matches) {
                    e.preventDefault(); send();
                  }
                }}
                placeholder="Type a reply"
                className="min-h-11! flex-1 resize-none rounded-[22px]! px-4 py-2.5"
              />
              <button
                type="button" onClick={send} disabled={!draft.trim() || busy === 'send'}
                aria-label={busy === 'send' ? 'Sending' : 'Send reply'}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary text-on-primary transition-colors hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-fg disabled:bg-subtle disabled:text-fg-muted"
              >
                <IconSend size={20} />
              </button>
            </div>
            <p className="hidden text-caption text-fg-muted [@media(pointer:fine)]:block">Enter sends · Shift + Enter for a new line</p>
          </>
        ) : (
          <Banner
            tone="info" title="Reply window closed"
            action={
              <span className="flex flex-wrap gap-2">
                <Button size="sm" href={`tel:+91${conv.phone}`} icon={IconPhone}>Call</Button>
                {resv.length > 0 && !confirmFollowup && (
                  <Button size="sm" onClick={() => setConfirmFollowup(true)}>Send reservation follow-up</Button>
                )}
              </span>
            }
          >
            WhatsApp only allows a typed reply within 24 hours of the customer’s last message.
            {confirmFollowup && (
              <span className="mt-2 flex flex-wrap items-center gap-2">
                <span>Send the approved follow-up about their reservation?</span>
                <Button size="sm" tone="primary" onClick={sendFollowup} disabled={busy === 'followup'}>
                  {busy === 'followup' ? 'Sending…' : 'Send'}
                </Button>
                <Button size="sm" tone="quiet" onClick={() => setConfirmFollowup(false)}>Cancel</Button>
              </span>
            )}
          </Banner>
        )}
      </div>
    </>
  );
}
