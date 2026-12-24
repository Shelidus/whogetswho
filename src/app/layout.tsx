import type { Metadata } from 'next';
import { connection } from 'next/server';
import './globals.css';
import './app.css';

export const metadata: Metadata = {
  title: 'Secret Santa Planner',
  description:
    'Organise gift exchanges, set exclusions, draw names privately, and share wish lists.',
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  await connection();

  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        <a className="skip-link" href="#main-content">
          Skip to main content
        </a>
        {children}
      </body>
    </html>
  );
}
