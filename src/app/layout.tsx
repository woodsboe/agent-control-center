import type { Metadata } from 'next';
import { GeistSans } from 'geist/font/sans';
import { GeistMono } from 'geist/font/mono';
import '@/styles/globals.css';
export const metadata: Metadata = {
  title: 'Agent Control Center',
  description: 'Local overview of assignments and agent activity.',
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={GeistSans.variable + ' ' + GeistMono.variable}
      suppressHydrationWarning
    >
      <body>
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try {document.documentElement.dataset.theme = localStorage.getItem('acc-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark':'light')}catch{}",
          }}
        />
        {children}
      </body>
    </html>
  );
}
