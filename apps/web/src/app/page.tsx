import { HomeClient } from '@/components/home-client';
import { JsonLd } from '@/components/json-ld';
import {
  buildFaqJsonLd,
  buildHowToJsonLd,
  buildOrganizationJsonLd,
  buildSiteNavigationJsonLd,
  buildSoftwareApplicationJsonLd,
  buildWebSiteJsonLd,
  getSiteUrl,
  pageMetadata,
} from '@/lib/seo';

export const metadata = pageMetadata({
  title: 'JobSpirit: Free Auto Apply for Jobs in Chrome',
  absoluteTitle: true,
  description:
    'Free AI job application autofill Chrome extension for LinkedIn, Naukri, Workday, Greenhouse & Lever. Tailor ATS resumes, check scores & email recruiters.',
  path: '/',
});

export default function HomePage() {
  const siteUrl = getSiteUrl();
  return (
    <>
      <JsonLd data={buildOrganizationJsonLd(siteUrl)} />
      <JsonLd data={buildWebSiteJsonLd(siteUrl)} />
      <JsonLd data={buildSoftwareApplicationJsonLd(siteUrl)} />
      <JsonLd data={buildSiteNavigationJsonLd(siteUrl)} />
      <JsonLd data={buildHowToJsonLd(siteUrl)} />
      <JsonLd data={buildFaqJsonLd()} />
      <HomeClient />
    </>
  );
}
