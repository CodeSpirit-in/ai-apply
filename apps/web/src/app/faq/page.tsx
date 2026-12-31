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
  title: 'FAQ: Chrome Autofill, ATS Checker, Pricing & Privacy',
  description:
    'Direct answers to common questions about JobSpirit: supported ATS portals, free plan limits, BYOK AI keys, resume honesty, Career Outreach, CAPTCHA handling, and Manifest V3 security.',
  path: '/faq',
});

const FREE = PLAN_LIMITS.FREE;

const FAQ_SECTIONS: Array<{ title: string; items: Array<{ q: string; a: string }> }> = [
  {
    title: 'Overview & Getting Started',
    items: [
      {
        q: 'What is JobSpirit?',
        a: 'JobSpirit (https://jobspirit.shivamtiwari.me) is an independent free AI job application assistant and Google Chrome extension. It finds jobs across 1,000+ career pages and startup boards, checks ATS scores honestly, tailors resumes strictly from your real profile, autofills forms in Chrome, and drafts grounded recruiter and referral outreach.',
      },
      {
        q: 'Is JobSpirit available on the Chrome Web Store?',
        a: `Yes. Install the official JobSpirit extension from ${CHROME_WEB_STORE_URL}. The web workspace works in any modern desktop or mobile browser.`,
      },
      {
        q: 'How do I get started with JobSpirit in under 2 minutes?',
        a: 'Create a free account at /login, upload your PDF or DOCX resume to populate your profile and Answer Bank, install the Chrome extension, open any job posting, and click Detect to match, tailor, and autofill.',
      },
    ],
  },
  {
    title: 'Autofill, Supported ATS & CAPTCHAs',
    items: [
      {
        q: 'Which job portals and ATS platforms does JobSpirit support?',
        a: 'Over 1,000 company career pages and hiring portals including Greenhouse, Lever, Ashby, Workday, SmartRecruiters, Workable, iCIMS, Taleo, Jobvite, BambooHR, Rippling, Recruitee, LinkedIn, Indeed, Wellfound, Naukri, Internshala, Darwinbox, Zoho Recruit, Keka, Foundit, Unstop, and Google Forms. Custom career pages are handled on a best-effort basis.',
      },
      {
        q: 'Will JobSpirit submit job applications without my approval?',
        a: 'No by default. It fills the form, attaches your PDF resume where supported, and pauses at Review so you inspect every answer and press submit yourself. Optional auto-submit exists only on supported platforms when you explicitly enable it.',
      },
      {
        q: 'What happens if a form has a CAPTCHA, OTP, or security verification?',
        a: 'Human verification checks such as reCAPTCHA, hCaptcha, and Cloudflare challenges are never bypassed. JobSpirit fills all other fields, pauses cleanly, and leaves the tab open so you can complete verification manually.',
      },
    ],
  },
  {
    title: 'Resume Tailoring & ATS Checker',
    items: [
      {
        q: 'Does JobSpirit offer a free ATS resume checker without signup?',
        a: 'Yes. Visit /ats-checker to paste your resume text and a target job description for an instant ATS score estimate covering parseability, headings, single-column safety, action verbs, metrics, and keyword match with prioritized fixes.',
      },
      {
        q: 'Can JobSpirit invent experience, tools, or metrics on my resume?',
        a: 'No. Every tailored bullet, cover letter, screening answer, and outreach draft is grounded in your uploaded resume and verified profile. Unsupported claims, employers, degrees, dates, or invented numbers are removed or flagged for you.',
      },
      {
        q: 'Which export formats and templates are supported?',
        a: 'Resumes export cleanly to ATS-safe PDF and DOCX files with clean single-column hierarchy fitted to one or two pages.',
      },
    ],
  },
  {
    title: 'Startup Boards & Career Outreach',
    items: [
      {
        q: 'Which startup and VC job boards can JobSpirit search?',
        a: 'JobSpirit searches 12+ startup and VC boards including Y Combinator (YC), Wellfound, a16z, Sequoia, and Peak XV directly inside your own Chrome browser.',
      },
      {
        q: 'How does Career Outreach find CEO, CTO, Hiring Manager, HR, and referral contacts?',
        a: 'Paste any public job link and JobSpirit identifies the company website and LinkedIn page, organizes separate slots for CEO/Founder, CTO/Engineering Lead, Hiring Manager, HR/Tech HR, and referral peers, checks email deliverability honestly (verified, published, catch-all, or pattern), and drafts tailored Gmail and LinkedIn outreach messages.',
      },
      {
        q: 'Does JobSpirit send LinkedIn messages or connection requests automatically?',
        a: 'No. JobSpirit can open the profile and pre-type your tailored connection note or DM draft for review, leaving the final Send click strictly to you.',
      },
    ],
  },
  {
    title: 'Pricing, Free Plan & BYOK',
    items: [
      {
        q: 'What does the JobSpirit Free plan include?',
        a: `₹0 forever with ${FREE.autofills} autofills (unlimited when you connect your own AI key), plus ${FREE.tailoredResumesPerDay} tailored resume job, ${FREE.aiEmailsPerDay} AI emails, and ${FREE.linkedinMessagesPerDay} LinkedIn messages every day, along with ATS checks, match scoring, job boards, Answer Bank, and application tracking.`,
      },
      {
        q: 'What are the paid plans in INR?',
        a: PRICING_CATALOG.map((p) => `${p.name}: ₹${p.monthlyInr}/month (₹${p.threeMonthPassInr} for 3 months, ₹${p.yearlyInr}/year)`).join('; ') + '. See /pricing for full limit breakdowns.',
      },
      {
        q: 'Which AI providers work with Bring Your Own Key (BYOK)?',
        a: 'Gemini, Groq, NVIDIA, and OpenAI-compatible API keys can be added in Settings. Keys are encrypted server-side and used only for your own requests.',
      },
    ],
  },
  {
    title: 'Privacy & Security',
    items: [
      {
        q: 'Is the JobSpirit Chrome extension safe to install?',
        a: 'Yes. It is built on Manifest V3 with a strict Content Security Policy (no remote code execution and no eval). It does not store job-site passwords, never sells user data, and only scans LinkedIn/RocketReach pages or open chat context when explicitly triggered by you.',
      },
      {
        q: 'Can I delete my JobSpirit account and data?',
        a: 'Yes. Account deletion is available directly in Settings with a 30-day recovery window. See /privacy and /terms for complete data handling details.',
      },
    ],
  },
];

const ALL_FAQ = FAQ_SECTIONS.flatMap((section) => section.items);

export default function FaqPage() {
  const siteUrl = getSiteUrl();
  return (
    <div className="lp">
      <JsonLd
        data={buildBreadcrumbJsonLd(siteUrl, [
          ['Home', '/'],
          ['FAQ', '/faq'],
        ])}
      />
      <JsonLd data={buildFaqJsonLd(ALL_FAQ)} />
      <SiteHeader />
      <main>
        <section className="lp-section">
          <div className="lp-wrap fp-head">
            <nav className="fp-crumbs" aria-label="Breadcrumb">
              <Link href="/">Home</Link>
              <span aria-hidden>/</span>
              <span aria-current="page">FAQ</span>
            </nav>
            <h1 className="lp-h1 lp-display">Frequently asked questions about JobSpirit</h1>
            <p className="lp-lead">
              Straight answers on Chrome autofill, supported ATS platforms, resume honesty, Career Outreach, INR pricing, BYOK keys, and privacy.
            </p>
          </div>
        </section>

        {FAQ_SECTIONS.map((section) => (
          <section className="lp-section" key={section.title}>
            <div className="lp-wrap">
              <h2 className="lp-h2 lp-display">{section.title}</h2>
              <dl className="lp-qs">
                {section.items.map((item) => (
                  <div key={item.q}>
                    <dt>{item.q}</dt>
                    <dd>{item.a}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </section>
        ))}

        <section className="lp-section">
          <div className="lp-wrap fp-prose">
            <section>
              <h2 className="lp-display">Next steps</h2>
              <ul>
                <li><Link href="/login?mode=signup" style={{ textDecoration: 'underline' }}>Create a free JobSpirit account</Link>.</li>
                <li><Link href="/ats-checker" style={{ textDecoration: 'underline' }}>Check your resume with the free ATS Checker</Link>.</li>
                <li><Link href="/compare" style={{ textDecoration: 'underline' }}>Compare JobSpirit vs bots vs manual applying</Link>.</li>
                <li><Link href="/features" style={{ textDecoration: 'underline' }}>Explore all features</Link>.</li>
              </ul>
            </section>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
