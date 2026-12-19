import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Ledger — real-time collaborative editor',
  description:
    'A collaborative rich-text editor: Yjs CRDT over websockets, presence and cursors, Postgres persistence with version history.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
