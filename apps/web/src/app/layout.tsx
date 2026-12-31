import type { Metadata } from 'next';
import Script from 'next/script';
import { Providers } from '@/components/providers';
import { getSiteUrl } from '@/lib/seo';
import './globals.css';

const siteUrl = getSiteUrl();

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  // Each public page sets its own canonical and share tags through pageMetadata().
  title: {
    default: 'JobSpirit: Free Auto Apply for Jobs in Chrome',
    template: '%s | JobSpirit',
  },
  description:
    'Free AI job application autofill Chrome extension for LinkedIn, Naukri, Workday, Greenhouse & Lever. Tailor ATS resumes, check scores & email recruiters.',
  applicationName: 'JobSpirit',
  authors: [{ name: 'JobSpirit', url: siteUrl }],
  creator: 'JobSpirit',
  publisher: 'JobSpirit',
  category: 'Careers & Productivity Software',
  icons: {
    icon: [
      { url: '/favicon-48x48.png', type: 'image/png', sizes: '48x48' },
      { url: '/icon-192.png', type: 'image/png', sizes: '192x192' },
      { url: '/favicon.ico', sizes: '32x32' },
      { url: '/icon.svg', type: 'image/svg+xml' },
      { url: '/favicon-32x32.png', type: 'image/png', sizes: '32x32' },
    ],
    shortcut: ['/favicon.ico'],
    apple: [{ url: '/apple-icon', sizes: '180x180', type: 'image/png' }],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-video-preview': -1,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN" suppressHydrationWarning>
      <head>
        <meta name="msvalidate.01" content="C7FEBDBAFC42E20F53A22E659D361783" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@600;700&family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:wght@400;500;600;700&display=swap"
        />
        <link rel="alternate" type="text/plain" href="/llms.txt" title="JobSpirit LLM Reference" />
        <link rel="alternate" type="text/plain" href="/llms-full.txt" title="JobSpirit Complete Reference" />
      </head>
      <body className="antialiased">
        <Script src="https://accounts.google.com/gsi/client" strategy="afterInteractive" />
        <Script src="https://checkout.razorpay.com/v1/checkout.js" strategy="afterInteractive" />
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
