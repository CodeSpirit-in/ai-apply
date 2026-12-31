import type { MetadataRoute } from 'next';
import { getSiteUrl } from '@/lib/seo';

const ALLOW_PUBLIC = [
  '/',
  '/features',
  '/ats-checker',
  '/compare',
  '/faq',
  '/about',
  '/pricing',
  '/login',
  '/privacy',
  '/terms',
  '/llms.txt',
  '/llms-full.txt',
  '/favicon.ico',
  '/favicon-32x32.png',
  '/favicon-48x48.png',
  '/icon-192.png',
  '/apple-icon',
  '/icon.svg',
  '/logo.svg',
  '/manifest.webmanifest',
  '/opengraph-image',
  '/twitter-image',
];
const DISALLOW_PRIVATE = [
  '/alerts',
  '/apply-pack',
  '/dashboard',
  '/applications',
  '/auto-apply',
  '/automation',
  '/cover-letters',
  '/discover',
  '/email-finder',
  '/insights',
  '/integrations',
  '/job-board',
  '/outreach',
  '/profile',
  '/recommended',
  '/recruiter',
  '/resumes',
  '/settings',
  '/startup-boards',
  '/api/',
];

export default function robots(): MetadataRoute.Robots {
  const siteUrl = getSiteUrl();
  const botAgents = [
    '*',
    'Googlebot',
    'Bingbot',
    'GPTBot',
    'OAI-SearchBot',
    'ChatGPT-User',
    'Google-Extended',
    'ClaudeBot',
    'Claude-User',
    'Claude-SearchBot',
    'PerplexityBot',
    'Perplexity-User',
    'Applebot',
    'Applebot-Extended',
    'DuckAssistBot',
    'meta-externalagent',
    'MistralAI-User',
    'YouBot',
    'Amazonbot',
  ];

  return {
    rules: botAgents.map((userAgent) => ({
      userAgent,
      allow: ALLOW_PUBLIC,
      disallow: DISALLOW_PRIVATE,
    })),
    sitemap: `${siteUrl}/sitemap.xml`,
    host: siteUrl,
  };
}
