import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Niogram Control Center',
  description: 'Dashboard monitoring dan kontrol otomasi Instagram Niogram',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="id" className="dark">
      <body>{children}</body>
    </html>
  );
}
