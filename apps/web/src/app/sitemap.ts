import type { MetadataRoute } from 'next';
import { FEATURE_LINKS, featurePath } from '@/lib/feature-links';
import { getSiteUrl } from '@/lib/seo';

/** Update when the public copy changes. A date that moves on every build teaches crawlers to ignore it. */
const CONTENT_UPDATED = '2026-12-31';
const LEGAL_UPDATED = '2026-12-20';

export default function sitemap(): MetadataRoute.Sitemap {
  const siteUrl = getSiteUrl();
  return [
    { url: `${siteUrl}/`, lastModified: CONTENT_UPDATED, changeFrequency: 'weekly', priority: 1 },
    { url: `${siteUrl}/features`, lastModified: CONTENT_UPDATED, changeFrequency: 'weekly', priority: 0.9 },
    { url: `${siteUrl}/ats-checker`, lastModified: CONTENT_UPDATED, changeFrequency: 'weekly', priority: 0.9 },
    { url: `${siteUrl}/compare`, lastModified: CONTENT_UPDATED, changeFrequency: 'monthly', priority: 0.85 },
    { url: `${siteUrl}/faq`, lastModified: CONTENT_UPDATED, changeFrequency: 'weekly', priority: 0.85 },
    { url: `${siteUrl}/about`, lastModified: CONTENT_UPDATED, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${siteUrl}/pricing`, lastModified: CONTENT_UPDATED, changeFrequency: 'monthly', priority: 0.85 },
    { url: `${siteUrl}/login`, lastModified: CONTENT_UPDATED, changeFrequency: 'monthly', priority: 0.8 },
    ...FEATURE_LINKS.map((f) => ({
      url: `${siteUrl}${featurePath(f.slug)}`,
      lastModified: CONTENT_UPDATED,
      changeFrequency: 'monthly' as const,
      priority: 0.8,
    })),
    ...['/privacy', '/terms'].map((path) => ({
      url: `${siteUrl}${path}`,
      lastModified: LEGAL_UPDATED,
      changeFrequency: 'yearly' as const,
      priority: 0.3,
    })),
  ];
}
