// FILE: oudane/app/layout.js  — REPLACE WHOLE FILE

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
          <div className="mx-auto w-full max-w-md px-4 pt-5 pb-40 md:max-w-2xl">
            {children}
          </div>
          <Nav />
        </AuthGate>
      </body>
    </html>
  );
}
