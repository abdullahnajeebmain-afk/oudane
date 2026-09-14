// FILE: oudane/app/layout.js
//
// Two shells. Under 1120px: a centred column with the bottom tab bar, which is
// what a phone at the counter uses. At or above it: the sidebar beside a
// full-width pane, and each screen lays out its own columns inside that pane.
//
// The mobile column's width cap and padding live on their own element that is
// switched to `display: contents` on desktop, so on a laptop that box stops
// generating and its constraints stop applying. Overriding them with desk:
// utilities does NOT work — Tailwind v4 emits custom @theme breakpoints ahead
// of the built-in ones, so md:max-w-2xl lands later in the stylesheet and wins
// at every width above 768px.
//
// On desktop the pane is h-screen and overflow-hidden on purpose — the columns
// scroll independently, so a long fragrance list cannot push the bill total
// off screen.

import { Inter, Inter_Tight } from 'next/font/google';
import './globals.css';
import AuthGate from '../components/AuthGate';
import Nav from '../components/Nav';

const inter = Inter({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-inter',
  display: 'swap',
});

// Titles and key figures only (font-display). Tighter, so a ₹ total reads as one shape.
const interTight = Inter_Tight({
  subsets: ['latin'],
  weight: ['600', '700'],
  variable: '--font-inter-tight',
  display: 'swap',
});

export const metadata = { title: 'OUDANE', description: 'Billing and customers' };

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,          // stops iOS zooming when an input is focused
  themeColor: '#FAF7F2',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en-IN" className={`${inter.variable} ${interTight.variable}`}>
      {/* Grammarly and similar extensions inject attributes into <body> before
          React hydrates, which React reports as a mismatch. Suppressing it here
          covers only this element's attributes, not the tree below it. */}
      <body
        suppressHydrationWarning
        className="min-h-screen bg-paper font-sans text-text antialiased"
      >
        <AuthGate>
          <div className="desk:flex desk:h-screen desk:overflow-hidden">
            <Nav />
            <div className="desk:h-screen desk:min-w-0 desk:flex-1 desk:overflow-hidden">
              <div className="mx-auto w-full max-w-md px-4 pb-14 pt-5 md:max-w-2xl desk:contents">
                {children}
              </div>
            </div>
          </div>
        </AuthGate>
      </body>
    </html>
  );
}
