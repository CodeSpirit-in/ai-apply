import React from 'react';
import { PRICING_CATALOG } from '@applypilot/config';
import { JsonLd } from '@/components/json-ld';
import { buildBreadcrumbJsonLd, getSiteUrl } from '@/lib/seo';
import { PricingShowcase } from './pricing-section';
import { SiteFooter } from './site-footer';
import { SiteHeader } from './site-header';
import './landing.css';
import './landing-motion.css';

/** /pricing for people who are not signed in. */
export function PublicPricing() {
  const siteUrl = getSiteUrl();
  return (
    <div className="lp">
      <JsonLd
        data={buildBreadcrumbJsonLd(siteUrl, [
          ['Home', '/'],
          ['Pricing', '/pricing'],
        ])}
      />
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'OfferCatalog',
          name: 'JobSpirit Plans & Pricing',
          url: `${siteUrl}/pricing`,
          itemListElement: [
            {
              '@type': 'Offer',
              name: 'Free Plan',
              price: '0',
              priceCurrency: 'INR',
              url: `${siteUrl}/pricing`,
            },
            ...PRICING_CATALOG.map((p) => ({
              '@type': 'Offer',
              name: `${p.name} Plan`,
              price: String(p.monthlyInr),
              priceCurrency: 'INR',
              description: p.tagline,
              url: `${siteUrl}/pricing`,
            })),
          ],
        }}
      />
      <SiteHeader />
      <main className="lp-section">
        <div className="lp-wrap">
          <h1 className="lp-h1 lp-display" style={{ marginBottom: 40 }}>
            JobSpirit pricing
          </h1>
          <PricingShowcase mode="marketing" />
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
