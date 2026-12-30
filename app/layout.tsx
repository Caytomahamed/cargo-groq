import type { ReactNode } from 'react';
import './style.css';

export const metadata = { title: 'Cargo staff dashboard' };
export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en" suppressHydrationWarning><body>{children}</body></html>;
}
