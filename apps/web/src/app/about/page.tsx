import Link from 'next/link';
import { CHROME_WEB_STORE_URL, PLAN_LIMITS, PRICING_CATALOG } from '@applypilot/config';
import { JsonLd } from '@/components/json-ld';
import { SUPPORTED_SITES } from '@/components/landing/landing-data';
import { SiteFooter } from '@/components/landing/site-footer';
import { SiteHeader } from '@/components/landing/site-header';
import { buildBreadcrumbJsonLd, buildOrganizationJsonLd, getSiteUrl, pageMetadata } from '@/lib/seo';
import '@/components/landing/landing.css';
import '@/components/landing/landing-motion.css';
import '../features/features.css';

export const metadata = pageMetadata({
  title: 'About JobSpirit: Review-First AI Job Assistant',
  description:
    'Learn about JobSpirit (jobspirit.shivamtiwari.me): mission, Manifest V3 Chrome extension, India & global ATS support, honest AI tailoring & pricing.',
  path: '/about',
});

export default function AboutPage() {
  const siteUrl = getSiteUrl();
  const starter = PRICING_CATALOG[0];
  return (
    <div className="lp">
      <JsonLd data={buildOrganizationJsonLd(siteUrl)} />
      <JsonLd
        data={buildBreadcrumbJsonLd(siteUrl, [
          ['Home', '/'],
          ['About', '/about'],
        ])}
      />
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'AboutPage',
          url: `${siteUrl}/about`,
          name: 'About JobSpirit',
          mainEntity: { '@id': `${siteUrl}/#organization` },
          inLanguage: 'en-IN',
        }}
      />
      <SiteHeader />
      <main>
        <section className="lp-section">
          <div className="lp-wrap fp-head">
            <nav className="fp-crumbs" aria-label="Breadcrumb">
              <Link href="/">Home</Link>
              <span aria-hidden>/</span>
              <span aria-current="page">About</span>
            </nav>
            <h1 className="lp-h1 lp-display">About JobSpirit</h1>
            <p className="lp-lead">
              JobSpirit (jobspirit.shivamtiwari.me) is an independent web workspace and Google Chrome extension built to cut repetitive job application typing while keeping honesty, privacy, and final submit clicks strictly under the applicant’s control.
            </p>
            <div className="lp-cta-row">
              <Link href="/login?mode=signup" className="lp-btn lp-btn-primary lp-btn-lg">
                Start free
              </Link>
              <a href={CHROME_WEB_STORE_URL} target="_blank" rel="noopener noreferrer" className="lp-btn lp-btn-ghost lp-btn-lg">
                Chrome Web Store
              </a>
            </div>
          </div>
        </section>

        <section className="lp-section">
          <div className="lp-wrap fp-prose">
            <section>
              <h2 className="lp-display">Product principles</h2>
              <ul>
                <li><strong>Review-first by default:</strong> Forms are filled in front of you; you inspect every answer and press submit.</li>
                <li><strong>No fabricated credentials:</strong> Tailored bullets, cover letters, screening answers, and outreach drafts are verified against your uploaded resume and profile.</li>
                <li><strong>India and global coverage:</strong> Built for both Indian portals (Naukri, Internshala, Keka, Darwinbox, Zoho Recruit, Foundit, Unstop) and global ATS platforms (Workday, Greenhouse, Lever, Ashby, SmartRecruiters, Workable, LinkedIn, Wellfound, Indeed).</li>
                <li><strong>Human verification respected:</strong> CAPTCHAs, OTPs, and login walls are paused for you to complete manually.</li>
                <li><strong>Privacy &amp; security:</strong> Chrome Manifest V3 with strict CSP, no job-site password storage, encrypted server-side API keys, zero data selling, and 30-day account deletion recovery.</li>
              </ul>
            </section>

            <section>
              <h2 className="lp-display">Supported platforms</h2>
              <p>{SUPPORTED_SITES.join(', ')}, plus custom company career pages on a best-effort basis.</p>
            </section>

            <section>
              <h2 className="lp-display">Transparent pricing</h2>
              <p>
                Free plan (₹0) includes {PLAN_LIMITS.FREE.autofills} autofills (unlimited with your own AI key), {PLAN_LIMITS.FREE.tailoredResumesPerDay} tailored resume job, {PLAN_LIMITS.FREE.aiEmailsPerDay} AI emails, and {PLAN_LIMITS.FREE.linkedinMessagesPerDay} LinkedIn messages every day. Paid plans start at ₹{starter.monthlyInr}/month ({starter.name}).
              </p>
            </section>

            <section>
              <h2 className="lp-display">Quick references</h2>
              <ul>
                <li><Link href="/features" style={{ textDecoration: 'underline' }}>All JobSpirit features</Link></li>
                <li><Link href="/ats-checker" style={{ textDecoration: 'underline' }}>Free ATS Resume Checker (no signup)</Link></li>
                <li><Link href="/compare" style={{ textDecoration: 'underline' }}>JobSpirit vs auto-apply bots vs manual applying</Link></li>
                <li><Link href="/faq" style={{ textDecoration: 'underline' }}>Frequently asked questions</Link></li>
                <li><Link href="/pricing" style={{ textDecoration: 'underline' }}>Plans and INR pricing</Link></li>
                <li><Link href="/llms.txt" style={{ textDecoration: 'underline' }}>AI &amp; LLM reference (/llms.txt)</Link></li>
              </ul>
            </section>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
