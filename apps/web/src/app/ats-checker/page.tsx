import Link from 'next/link';
import { JsonLd } from '@/components/json-ld';
import { PublicAtsChecker } from '@/components/public-ats-checker';
import { buildBreadcrumbJsonLd, getSiteUrl, pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({
  title: 'Free ATS Resume Checker — Instant Score & Keyword Fixes',
  description:
    'Check if your resume passes ATS parsers like Workday, Greenhouse, Lever, and Taleo. Paste your resume and job description for an instant free score, checks, and prioritized fixes.',
  path: '/ats-checker',
});

export default function AtsCheckerPage() {
  const siteUrl = getSiteUrl();
  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-10 sm:px-6">
      <JsonLd
        data={buildBreadcrumbJsonLd(siteUrl, [
          ['Home', '/'],
          ['Free ATS Resume Checker', '/ats-checker'],
        ])}
      />
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'WebApplication',
          name: 'JobSpirit Free ATS Resume Checker',
          url: `${siteUrl}/ats-checker`,
          applicationCategory: 'BusinessApplication',
          operatingSystem: 'Web',
          isAccessibleForFree: true,
          publisher: { '@id': `${siteUrl}/#organization` },
          description:
            'Check resume parseability, single-column safety, headings, action verbs, metrics, and job keyword match with instant prioritized fixes. No signup required.',
        }}
      />
      <div className="space-y-2">
        <Link href="/" className="text-xs font-medium text-muted-foreground hover:underline">
          ← Back to JobSpirit
        </Link>
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Free ATS Resume Checker</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Paste your resume text and any job description to check parseability, single-column safety, standard headings,
          action verbs, metrics, and keyword match — with ranked fixes. No signup required.
        </p>
      </div>
      <PublicAtsChecker />
      <p className="text-xs text-muted-foreground">
        An honest estimate, not a guarantee: no ATS publishes its exact scoring formula. Sign up free to upload a PDF/DOCX,
        preview ATS-safe templates like Jake&apos;s Tech, and auto-fix flagged bullets truthfully.
      </p>
    </main>
  );
}
