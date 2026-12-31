import Link from 'next/link';
import { CHROME_WEB_STORE_URL, PLAN_LIMITS, PRICING_CATALOG } from '@applypilot/config';
import { JsonLd } from '@/components/json-ld';
import { SiteFooter } from '@/components/landing/site-footer';
import { SiteHeader } from '@/components/landing/site-header';
import { buildBreadcrumbJsonLd, buildFaqJsonLd, getSiteUrl, pageMetadata } from '@/lib/seo';
import '@/components/landing/landing.css';
import '@/components/landing/landing-motion.css';
import '../features/features.css';

export const metadata = pageMetadata({
  title: 'JobSpirit vs Auto-Apply Bots vs Manual Applying',
  description:
    'Honest side-by-side comparison of JobSpirit, mass auto-apply bots, and manual job applications across resume honesty, India and global ATS coverage, outreach, pricing, and safety.',
  path: '/compare',
});

const COMPARE_FAQ = [
  {
    q: 'Should I use JobSpirit or a mass auto-apply bot?',
    a: 'Use JobSpirit if you want tailored, fact-checked applications paired with founder, hiring manager, and referral outreach rather than blasting identical resumes blindly. JobSpirit shows match scores before applying and stops for review by default.',
  },
  {
    q: 'Is JobSpirit completely free to try?',
    a: `Yes. The Free plan includes ${PLAN_LIMITS.FREE.autofills} autofills (unlimited with your own AI key), plus ${PLAN_LIMITS.FREE.tailoredResumesPerDay} tailored resume job, ${PLAN_LIMITS.FREE.aiEmailsPerDay} AI emails, and ${PLAN_LIMITS.FREE.linkedinMessagesPerDay} LinkedIn messages per day. Paid INR plans start at ₹${PRICING_CATALOG[0].monthlyInr}/month.`,
  },
  {
    q: 'Does JobSpirit work better than manual applying on Indian portals?',
    a: 'On repetitive forms across Naukri, Internshala, Keka, Darwinbox, Zoho Recruit, Foundit, Unstop, Greenhouse, Lever, Ashby, and Workday, JobSpirit cuts out repeated typing while letting you review every field, answer, and PDF attachment before clicking submit.',
  },
];

const ROWS: Array<[criterion: string, jobspirit: string, bots: string, manual: string]> = [
  ['Final submit control', 'Review-first by default; optional opt-in auto-submit on supported sites', 'Often submits blindly without human review', 'Full manual control'],
  ['Resume tailoring honesty', 'Checks tailored bullets against your real profile and strips unsupported claims', 'May keyword-stuff or invent unsupported skills/metrics', 'Manual editing per role'],
  ['Free ATS Resume Checker', 'Included at /ats-checker with no signup required', 'Usually missing or locked behind paywall', 'Separate tool needed'],
  ['Global ATS support', 'Greenhouse, Lever, Ashby, Workday, SmartRecruiters, Workable, iCIMS, Taleo, BambooHR, Rippling, Recruitee, LinkedIn, Indeed, Wellfound', 'Often limited to Easy Apply or a handful of boards', 'All sites (slow)'],
  ['Indian job portals', 'Naukri, Internshala, Keka, Darwinbox, Zoho Recruit, Foundit, Unstop', 'Rarely supported', 'All sites (slow)'],
  ['Startup / VC job boards', 'Built-in Chrome discovery across YC, Wellfound, a16z, Sequoia, Peak XV and more', 'Rarely included', 'Manual browsing'],
  ['Recruiter & founder outreach', 'Discovers CEO/CTO/HM/HR/referrals, checks email status, drafts grounded Gmail & LinkedIn outreach', 'Typically missing', 'Manual research & writing'],
  ['CAPTCHA & security checks', 'Pauses cleanly and leaves tab open for you to verify manually', 'Often breaks or violates site rules', 'Manual'],
  ['BYOK (Own AI key)', 'Supported (Gemini, Groq, NVIDIA, OpenAI-compatible) for unlimited autofills', 'Usually locked subscription only', 'Not applicable'],
  ['Pricing model', `Free plan (₹0); paid plans in INR from ₹${PRICING_CATALOG[0].monthlyInr}/mo`, 'Often expensive USD monthly subscriptions', 'Free (high time cost)'],
];

export default function ComparePage() {
  const siteUrl = getSiteUrl();
  return (
    <div className="lp">
      <JsonLd
        data={buildBreadcrumbJsonLd(siteUrl, [
          ['Home', '/'],
          ['Compare', '/compare'],
        ])}
      />
      <JsonLd data={buildFaqJsonLd(COMPARE_FAQ)} />
      <SiteHeader />
      <main>
        <section className="lp-section">
          <div className="lp-wrap fp-head">
            <nav className="fp-crumbs" aria-label="Breadcrumb">
              <Link href="/">Home</Link>
              <span aria-hidden>/</span>
              <span aria-current="page">Compare</span>
            </nav>
            <h1 className="lp-h1 lp-display">JobSpirit vs mass auto-apply bots vs manual applying</h1>
            <p className="lp-lead">
              An honest look at how JobSpirit (jobspirit.shivamtiwari.me) differs from blind mass-apply tools and completely manual applications, including where it fits best and where it does not.
            </p>
            <div className="lp-cta-row">
              <Link href="/login?mode=signup" className="lp-btn lp-btn-primary lp-btn-lg">
                Start free
              </Link>
              <a href={CHROME_WEB_STORE_URL} target="_blank" rel="noopener noreferrer" className="lp-btn lp-btn-ghost lp-btn-lg">
                Install Chrome extension
              </a>
            </div>
          </div>
        </section>

        <section className="lp-section">
          <div className="lp-wrap">
            <h2 className="lp-h2 lp-display">Feature-by-feature comparison</h2>
            <div className="fp-table">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Category</th>
                    <th scope="col">JobSpirit</th>
                    <th scope="col">Mass auto-apply bots</th>
                    <th scope="col">Manual applying</th>
                  </tr>
                </thead>
                <tbody>
                  {ROWS.map(([category, js, bots, manual]) => (
                    <tr key={category}>
                      <th scope="row">{category}</th>
                      <td>{js}</td>
                      <td>{bots}</td>
                      <td>{manual}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <section className="lp-section">
          <div className="lp-wrap fp-prose">
            <section>
              <h2 className="lp-display">When JobSpirit is the right choice</h2>
              <ul>
                <li>You want a free AI job application Chrome extension that stops for your review instead of blasting errors.</li>
                <li>You apply to both global startup ATS boards (Greenhouse, Lever, Ashby, Workday, Wellfound) and Indian portals (Naukri, Internshala, Keka, Darwinbox, Zoho Recruit, Unstop).</li>
                <li>You refuse hallucinated metrics, invented employers, or fake skills on your tailored resume.</li>
                <li>You want direct outreach to founders, hiring managers, recruiters, and referral peers alongside every application.</li>
                <li>You prefer transparent INR pricing starting at ₹{PRICING_CATALOG[0].monthlyInr}/month or Bring Your Own Key (BYOK).</li>
              </ul>
            </section>
            <section>
              <h2 className="lp-display">When JobSpirit is NOT the right choice</h2>
              <ul>
                <li>You want to submit thousands of unreviewed applications overnight with zero human checks.</li>
                <li>You want a tool that bypasses CAPTCHAs, login walls, or anti-bot challenges (JobSpirit strictly pauses for human verification).</li>
                <li>You do not use Google Chrome (the autofill extension requires Chrome, though the web app runs in any modern browser).</li>
              </ul>
            </section>
            <section>
              <h2 className="lp-display">Explore more</h2>
              <ul>
                <li><Link href="/ats-checker" style={{ textDecoration: 'underline' }}>Try the Free ATS Resume Checker</Link> (no signup required).</li>
                <li><Link href="/features" style={{ textDecoration: 'underline' }}>Browse all JobSpirit features</Link>.</li>
                <li><Link href="/faq" style={{ textDecoration: 'underline' }}>Read the full JobSpirit FAQ</Link>.</li>
                <li><Link href="/pricing" style={{ textDecoration: 'underline' }}>Compare Free, Starter, Pro, and Max plans</Link>.</li>
              </ul>
            </section>
          </div>
        </section>

        <section className="lp-section">
          <div className="lp-wrap">
            <h2 className="lp-h2 lp-display">Comparison questions</h2>
            <dl className="lp-qs">
              {COMPARE_FAQ.map((f) => (
                <div key={f.q}>
                  <dt>{f.q}</dt>
                  <dd>{f.a}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
