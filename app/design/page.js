// FILE: oudane/app/design/page.js
//
// Review page for direction A ("Brass ledger"): every semantic token and shared
// component on one screen, so the owner can judge the system before screens
// move onto it. Not linked from the nav. Delete once DESIGN.md is finalised.

'use client';

import { useState } from 'react';
import {
  Badge, Banner, Button, Card, Choice, EmptyState, Field, IconButton, List, ListRow,
  PageHeader, SectionHeader, Segmented, Select, Sheet, Stat, TextInput,
} from '../../components/ui';
import {
  IconAccount, IconBill, IconClose, IconMessage, IconMore, IconOffer, IconPlus,
  IconReservation, IconSales, IconSearch, IconStock,
} from '../../components/icons';

const SWATCHES = [
  ['Page', 'bg-bg', '#FFFFFF'], ['Card', 'bg-card', '#FFFFFF'], ['Subtle', 'bg-subtle', '#F5F5F5'],
  ['Hover', 'bg-hover', '#FEFCE8'], ['Pressed', 'bg-pressed', '#FEF9C3'], ['Selected', 'bg-selected', '#FEF08A'],
  ['Border', 'bg-border', '#E5E5E5'], ['Input border', 'bg-border-input', '#8A8A8A'],
  ['Text', 'bg-fg', '#1C1917'], ['Secondary text', 'bg-fg-secondary', '#525252'], ['Muted text', 'bg-fg-muted', '#737373'],
  ['Primary', 'bg-primary', '#1C1917'], ['Brand', 'bg-brand', '#EAB308'], ['Brand text', 'bg-brand-fg', '#A16207'], ['Brand fill', 'bg-brand-subtle', '#FEFCE8'],
  ['Success', 'bg-success-fg', '#1E7A4A'], ['Warning', 'bg-warning-fg', '#C2410C'], ['Critical', 'bg-critical-fg', '#B42318'], ['Info', 'bg-info-fg', '#175CD3'],
];

const NAV = [[IconBill, 'Bill'], [IconStock, 'Inventory'], [IconSales, 'Sales'], [IconReservation, 'Reservations'], [IconMore, 'More']];

export default function DesignReview() {
  const [range, setRange] = useState('today');
  const [kind, setKind] = useState('bill_percent');
  const [sheet, setSheet] = useState(false);

  return (
    <div className="bg-bg desk:h-screen desk:overflow-y-auto desk:p-6">
      <div className="mx-auto max-w-3xl space-y-8 pb-10">
        <PageHeader
          title="Design review"
          subtitle="Direction A · Brass ledger — nothing here is final until you say so"
          actions={<Button tone="primary" icon={IconPlus}>New offer</Button>}
        />

        <section>
          <SectionHeader title="Colour roles" />
          <div className="grid grid-cols-2 gap-2 desk:grid-cols-4">
            {SWATCHES.map(([name, cls, hex]) => (
              <div key={name} className="flex items-center gap-3 rounded-control border border-border bg-card p-2">
                <span className={`h-9 w-9 shrink-0 rounded-[6px] border border-border ${cls}`} />
                <span className="min-w-0">
                  <span className="block truncate text-body-sm font-medium">{name}</span>
                  <span className="block text-caption text-fg-muted tabular-nums">{hex}</span>
                </span>
              </div>
            ))}
          </div>
        </section>

        <section>
          <SectionHeader title="Type scale" />
          <Card className="space-y-2">
            <p className="font-display text-display font-semibold tracking-[-0.02em] tabular-nums">₹7,374 · Display 28</p>
            <p className="text-title font-semibold">Section title · 20</p>
            <p className="text-body">Body and every input · 16</p>
            <p className="text-body-sm">Desktop body, labels · 14</p>
            <p className="text-small text-fg-secondary">Secondary line, help text · 13</p>
            <p className="text-caption text-fg-muted">Meta, table heads, tab labels · 12</p>
          </Card>
        </section>

        <section>
          <SectionHeader title="Buttons" />
          <Card className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button tone="primary">Save offer</Button>
              <Button tone="secondary">Cancel</Button>
              <Button tone="quiet">Skip</Button>
              <Button tone="destructive-soft">End offer</Button>
              <Button tone="destructive">End now</Button>
              <Button tone="primary" disabled>Choose an amount</Button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button tone="secondary" size="sm">Edit</Button>
              <Button tone="primary" size="lg" icon={IconPlus}>Add stock</Button>
              <IconButton icon={IconSearch} label="Search" />
              <IconButton icon={IconClose} label="Close" />
            </div>
            <Button tone="primary" size="lg" block>Paid UPI · ₹5,523</Button>
          </Card>
        </section>

        <section>
          <SectionHeader title="Badges and banners" />
          <div className="mb-3 flex flex-wrap gap-2">
            <Badge>Ended</Badge><Badge tone="brand">Running</Badge><Badge tone="success">Collected</Badge>
            <Badge tone="warning">Low stock</Badge><Badge tone="critical">Flagged</Badge><Badge tone="info">Requested</Badge>
          </div>
          <div className="space-y-2">
            <Banner tone="warning" title="Two offers overlap">B1G1 (14–16 Sep) and B1G1 (14–15 Sep) are both running. Bills can only use one.</Banner>
            <Banner tone="critical" title="Couldn’t load sales" action={<Button size="sm">Retry</Button>}>No internet connection.</Banner>
            <Banner tone="success" title="Offer saved" />
          </div>
        </section>

        <section>
          <SectionHeader title="Lists" count={3} action={<Button tone="quiet" size="sm">See all</Button>} />
          <List>
            <ListRow title="Diwali" subtitle="15% off the bill · until 23 Sep" trailing={<Badge tone="brand">Running</Badge>} onClick={() => {}} />
            <ListRow title="Musk Soft 100ml at ₹750" subtitle="Special price · no end date" trailing={<Badge tone="brand">Running</Badge>} onClick={() => {}} />
            <ListRow title="B1G1" subtitle="Buy 1, get 1 free · ended 14 Sep" trailing={<Badge>Ended</Badge>} onClick={() => {}} />
          </List>
        </section>

        <section>
          <SectionHeader title="Form" />
          <Card className="space-y-4">
            <Field label="Kind of offer">
              {() => (
                <div className="grid grid-cols-1 gap-2 desk:grid-cols-3">
                  <Choice selected={kind === 'bill_percent'} onClick={() => setKind('bill_percent')} description="Every bottle in the bill">% off the bill</Choice>
                  <Choice selected={kind === 'special'} onClick={() => setKind('special')} description="One fragrance and size">Special price</Choice>
                  <Choice selected={kind === 'bxgy'} onClick={() => setKind('bxgy')} description="Pairs within a size">Buy X get Y</Choice>
                </div>
              )}
            </Field>
            <div className="grid grid-cols-1 gap-4 desk:grid-cols-2">
              <Field label="Name" help="Customers see this on the bill.">
                {(p) => <TextInput {...p} placeholder="e.g. Diwali 10%" />}
              </Field>
              <Field label="Percent off" error="Must be between 1 and 100.">
                {(p) => <TextInput {...p} inputMode="numeric" defaultValue="120" suffix="%" />}
              </Field>
              <Field label="Fragrance" optional>
                {(p) => <Select {...p}><option>Any fragrance</option><option>Oud Classic</option></Select>}
              </Field>
              <Field label="Phone">
                {(p) => <TextInput {...p} inputMode="numeric" prefix="+91" placeholder="10 digits" />}
              </Field>
            </div>
            <div className="flex justify-end gap-2 border-t border-border pt-4">
              <Button tone="secondary">Cancel</Button>
              <Button tone="primary">Save offer</Button>
            </div>
          </Card>
        </section>

        <section>
          <SectionHeader title="Figures and range" />
          <Card className="space-y-4">
            <Segmented label="Period" options={[['today', 'Today'], ['7', '7 days'], ['30', '30 days']]} value={range} onChange={setRange} />
            <div className="grid grid-cols-2 gap-4 desk:grid-cols-3">
              <Stat label="Revenue today" value="₹7,374" detail="15 bottles · 7 bills" emphasis />
              <Stat label="Cash" value="₹1,851" detail="3 bills · in the drawer" />
              <Stat label="UPI" value="₹5,523" detail="4 bills" />
            </div>
          </Card>
        </section>

        <section>
          <SectionHeader title="Empty state and sheet" />
          <Card padded={false}>
            <EmptyState title="No reservations yet" action={<Button tone="primary" icon={IconPlus} onClick={() => setSheet(true)}>Add reservation</Button>}>
              Reservations from WhatsApp and the counter appear here.
            </EmptyState>
          </Card>
        </section>

        <section>
          <SectionHeader title="Tab bar" />
          <div className="flex overflow-hidden rounded-card border border-border bg-card">
            {NAV.map(([Icon, text], i) => (
              <span key={text} className={`relative flex h-14 flex-1 flex-col items-center justify-center gap-0.5 text-caption ${
                i === 2 ? 'font-semibold text-fg before:absolute before:inset-x-3 before:top-0 before:h-[3px] before:rounded-b-sm before:bg-brand' : 'font-medium text-fg-muted'
              }`}>
                <Icon size={22} />{text}
              </span>
            ))}
          </div>
          <div className="mt-2 flex gap-3 text-fg-secondary">
            <IconMessage /><IconOffer /><IconAccount />
          </div>
        </section>
      </div>

      {sheet && (
        <Sheet
          title="Add reservation" onClose={() => setSheet(false)}
          footer={<div className="flex gap-2"><Button tone="secondary" block onClick={() => setSheet(false)}>Cancel</Button><Button tone="primary" block>Create reservation</Button></div>}
        >
          <div className="space-y-4">
            <Field label="Customer phone">{(p) => <TextInput {...p} prefix="+91" inputMode="numeric" />}</Field>
            <Field label="Fragrance">{(p) => <Select {...p}><option>Choose…</option></Select>}</Field>
          </div>
        </Sheet>
      )}
    </div>
  );
}
