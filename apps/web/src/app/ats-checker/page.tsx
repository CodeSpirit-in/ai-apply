import Link from 'next/link';
import { JsonLd } from '@/components/json-ld';
import { SiteFooter } from '@/components/landing/site-footer';
import { SiteHeader } from '@/components/landing/site-header';
import { PublicAtsChecker } from '@/components/public-ats-checker';
import { buildBreadcrumbJsonLd, buildFaqJsonLd, getSiteUrl, pageMetadata } from '@/lib/seo';
import '@/components/landing/landing.css';
import '@/components/landing/landing-motion.css';
import '../features/features.css';

export const metadata = pageMetadata({
  title: 'Free ATS Resume Checker — Instant Score & Keyword Fixes',
  description:
    'Check if your resume passes ATS parsers like Workday, Greenhouse, Lever, and Taleo. Paste your resume and job description for an instant free score, checks, and prioritized fixes.',
  path: '/ats-checker',
});

const ATS_FAQ = [
  {
    q: 'How accurate is an ATS resume score?',
    a: 'No ATS vendor publishes its exact proprietary scoring formula. JobSpirit gives an honest heuristic estimate covering parseability, single-column layout safety, standard headings, action verbs, measurable impact, and keyword alignment with the target job description.',
  },
  {
    q: 'Do I need to sign up to use the JobSpirit ATS checker?',
    a: 'No. Paste your resume text and job description right on this page for an instant free score and ranked fixes. Creating a free account unlocks PDF/DOCX uploads, ATS-safe templates, and grounded bullet rewrites.',
  },
  {
    q: 'Which ATS parsers does this check cover?',
    a: 'The formatting and keyword rules target common enterprise and startup parsers including Workday, Greenhouse, Lever, Ashby, Taleo, iCIMS, SmartRecruiters, Workable, and Zoho Recruit.',
  },
];

export default function AtsCheckerPage() {
  const siteUrl = getSiteUrl();
  return (
    <div className="lp">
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
      <JsonLd data={buildFaqJsonLd(ATS_FAQ)} />
      <SiteHeader />
      <main className="mx-auto max-w-5xl space-y-8 px-4 py-10 sm:px-6">
        <div className="space-y-3">
          <nav className="fp-crumbs" aria-label="Breadcrumb">
            <Link href="/">Home</Link>
            <span aria-hidden>/</span>
            <span aria-current="page">Free ATS Resume Checker</span>
          </nav>
          <h1 className="lp-h1 lp-display">Free ATS Resume Checker</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Paste your resume text and any job description to check parseability, single-column safety, standard headings,
            action verbs, metrics, and keyword match — with ranked fixes. No signup required.
          </p>
        </div>
        <PublicAtsChecker />
        <p className="text-xs text-muted-foreground">
          An honest estimate, not a guarantee: no ATS publishes its exact scoring formula.{' '}
          <Link href="/login?mode=signup" className="underline">
            Sign up free
          </Link>{' '}
          to upload a PDF/DOCX, preview ATS-safe templates, and fix flagged bullets truthfully from your real experience.
        </p>

        <section className="space-y-4 border-t border-border pt-8">
          <h2 className="lp-h2 lp-display">ATS checker questions</h2>
          <dl className="lp-qs">
            {ATS_FAQ.map((f) => (
              <div key={f.q}>
                <dt>{f.q}</dt>
                <dd>{f.a}</dd>
              </div>
            ))}
          </dl>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
