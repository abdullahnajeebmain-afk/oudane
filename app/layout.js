// FILE LOCATION: oudane/app/layout.js
// REPLACE the whole file that create-next-app generated.

import './globals.css';
import AuthGate from '../components/AuthGate';

export const metadata = {
  title: 'OUDANE',
  description: 'Billing and customers',
};

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1, // stops iOS zooming in when an input is focused
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-stone-950 text-stone-100 antialiased">
        <AuthGate>
          <div className="mx-auto w-full max-w-md px-4 pb-24 pt-5 md:max-w-2xl">
            {children}
          </div>
        </AuthGate>
      </body>
    </html>
  );
}
