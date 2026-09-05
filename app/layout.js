// FILE: oudane/app/layout.js
//
// Two shells. Under 1120px: a centred column with the bottom tab bar, which is
// what a phone at the counter uses. At or above it: the sidebar beside a
// full-width pane, and each screen lays out its own columns inside that pane.
//
// On desktop this container is h-screen and overflow-hidden on purpose — the
// panes scroll independently, so the fragrance list can run long without
// pushing the bill total off screen.

import { Inter } from 'next/font/google';
import './globals.css';
import AuthGate from '../components/AuthGate';
import Nav from '../components/Nav';

const inter = Inter({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-inter',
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
    <html lang="en" className={inter.variable}>
      <body className="min-h-screen bg-paper font-sans text-text antialiased">
        <AuthGate>
          <div className="desk:flex desk:h-screen desk:overflow-hidden">
            <Nav />
            <div className="mx-auto w-full max-w-md px-4 pb-40 pt-5 md:max-w-2xl desk:mx-0 desk:h-screen desk:min-w-0 desk:max-w-none desk:flex-1 desk:overflow-hidden desk:p-0">
              {children}
            </div>
          </div>
        </AuthGate>
      </body>
    </html>
  );
}
