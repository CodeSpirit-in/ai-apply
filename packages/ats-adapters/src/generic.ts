import type { ATSPlatform, FormSchema, JobDetails } from '@applypilot/shared-types';
import {
  BaseATSAdapter,
  findApplyOrRegisterButton,
  findOpenApplicationModal,
  hostedApplicationFrame,
  isRendered,
  querySelectorAllDeep,
  waitFor,
} from './base';

/**
 * Generic Website & Custom Career Page Adapter
 *
 * Detects any normal website containing an interactive form or open application modal
 * (excluding header/search inputs) or career/job posting pages (`JobPosting` JSON-LD / career URL keywords).
 * Opens the active application and submits only a recognizable final application action after approval.
 */
export class GenericATSAdapter extends BaseATSAdapter {
  readonly platform: ATSPlatform = 'GENERIC';
  readonly displayName = 'Website Form';
  readonly supportsAutoSubmit = true;

  async detect(url: string, doc?: Document): Promise<boolean> {
    const lower = url.toLowerCase();
    const hasCareerUrlHint = /\/(job|jobs|career|careers|apply|position|opening|role|form|contact|register)\b/i.test(lower);

    if (!doc) {
      return hasCareerUrlHint;
    }

    const hasJobSchema = Array.from(
      doc.querySelectorAll('script[type="application/ld+json"]'),
    ).some((s) => (s.textContent || '').includes('JobPosting'));

    const realInputs = querySelectorAllDeep(
      doc, 'input:not([type="hidden"]):not([type="search"]):not([type="submit"]):not([type="button"]), textarea, select',
    ).filter((el) => !el.closest('[role="search"], nav, header') && isRendered(el));

    const hasApplyOrRegister = Boolean(findApplyOrRegisterButton(doc));
    return (
      hasJobSchema ||
      Boolean(hostedApplicationFrame(doc)) ||
      Boolean(findOpenApplicationModal(doc)) ||
      realInputs.length >= 2 ||
      hasApplyOrRegister ||
      (hasCareerUrlHint && (realInputs.length >= 1 || Boolean(doc.querySelector('h1'))))
    );
  }

  override async prepareForm(doc?: Document): Promise<boolean> {
    if (!doc) return false;
    if (this.getFormStatus(doc).ready) return true;
    const trigger = this.triggerApply(doc);
    if (!trigger.triggered) return false;
    await waitFor(doc, () => this.getFormStatus(doc).ready, 3500);
    return this.getFormStatus(doc).ready;
  }

  override async detectForm(doc?: Document, inspectOptions = false): Promise<FormSchema> {
    const schema = await super.detectForm(doc, inspectOptions);
    const filteredFields = schema.fields.filter((f) => {
      return f.type !== 'text' || !/^(?:search(?: (?:jobs|keywords))?|job search|search box)$/i.test(f.label.trim());
    });
    const filteredCustom = filteredFields.filter((f) => !f.semanticKey && f.type !== 'file');
    return {
      ...schema,
      fields: filteredFields,
      customQuestions: filteredCustom,
    };
  }

  async extractJobDetails(url: string, doc?: Document): Promise<JobDetails> {
    const parsedUrl = new URL(url);
    const title =
      doc?.querySelector('h1')?.textContent?.trim() ||
      doc?.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim() ||
      doc?.title?.trim() ||
      'Web Form / Role';

    const companyName =
      doc?.querySelector('meta[property="og:site_name"]')?.getAttribute('content')?.trim() ||
      parsedUrl.hostname.replace(/^(www|jobs|apply|careers)\./, '').split('.')[0] ||
      'Website';

    const description =
      doc?.querySelector('main, article, [class*="description" i]')?.textContent?.trim() ||
      doc?.querySelector('meta[name="description"]')?.getAttribute('content')?.trim() ||
      `Imported from ${url}`;

    return {
      companyName,
      title: title.slice(0, 200),
      description: description.slice(0, 8000),
      applicationUrl: url,
      sourcePlatform: 'MANUAL',
      metadata: {
        atsPlatform: 'GENERIC',
        atsDisplayName: 'Website Form',
      },
    };
  }
}
