import React from 'react';
import Link from 'next/link';
import { BrandMark } from '@/components/brand-logo';
import { FEATURE_LINKS, featurePath } from '@/lib/feature-links';

type FooterLink = [label: string, href: string];

const PRODUCT_LINKS: FooterLink[] = [
  ['How it works', '/#how'],
  ['ATS resume checker', '/ats-checker'],
  ['Compare JobSpirit', '/compare'],
  ['Supported sites', '/#sites'],
  ['Proof', '/#proof'],
  ['Pricing', '/pricing'],
  ['FAQ', '/faq'],
  ['Sign in', '/login'],
];

const COMPANY_LINKS: FooterLink[] = [
  ['About', '/about'],
  ['Feedback', '/#feedback'],
  ['Contact', '/#feedback'],
  ['Privacy policy', '/privacy'],
  ['Terms of service', '/terms'],
  ['AI guide', '/llms.txt'],
];

const FOOTER_FEATURE_LINKS: FooterLink[] = [
  ['All features', '/features'],
  ...FEATURE_LINKS.map((feature): FooterLink => [feature.label, featurePath(feature.slug)]),
];
const FEATURE_SPLIT = Math.ceil(FOOTER_FEATURE_LINKS.length / 2);

function FooterColumn({ title, links }: { title: string; links: FooterLink[] }) {
  return (
    <nav aria-label={title}>
      <h2>{title}</h2>
      {links.map(([label, href]) =>
        href.startsWith('/') && !href.includes('#') && !href.endsWith('.txt') ? (
          <Link key={label} href={href}>{label}</Link>
        ) : (
          <a key={label} href={href}>{label}</a>
        ),
      )}
    </nav>
  );
}

export function SiteFooter() {
  return (
    <footer className="lp-foot">
      <div className="lp-foot-in">
        <div className="lp-foot-top">
          <div className="lp-foot-about">
            <Link href="/" className="lp-brand lp-display" aria-label="JobSpirit home">
              <BrandMark size={28} />
              JobSpirit
            </Link>
            <p>An assistant for job applications. It fills the forms, you review and submit.</p>
            <span>Web and Chrome extension</span>
          </div>
          <div className="lp-foot-feature-columns">
            <FooterColumn title="Features" links={FOOTER_FEATURE_LINKS.slice(0, FEATURE_SPLIT)} />
            <FooterColumn title="More features" links={FOOTER_FEATURE_LINKS.slice(FEATURE_SPLIT)} />
          </div>
          <div className="lp-foot-product-columns">
            <FooterColumn title="Product" links={PRODUCT_LINKS} />
            <FooterColumn title="Hiring" links={[['Recruiter portal', '/recruiter']]} />
          </div>
          <FooterColumn title="Company" links={COMPANY_LINKS} />
        </div>
        <svg className="lp-foot-word" viewBox="0 0 1000 232" aria-hidden focusable="false">
          <text x="-6" y="182" textLength="1010" lengthAdjust="spacingAndGlyphs">
            JobSpirit
          </text>
        </svg>
        <div className="lp-foot-end">
          <span>© {new Date().getFullYear()} JobSpirit. All rights reserved.</span>
          <span>JobSpirit · Web &amp; Chrome extension</span>
        </div>
      </div>
    </footer>
  );
}
