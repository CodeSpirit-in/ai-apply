import type { ATSPlatform, FormSchema, FormStatusResult, JobDetails, TriggerActionResult } from '@applypilot/shared-types';
import {
  BaseATSAdapter,
  findApplyOrRegisterButton,
  findOpenApplicationModal,
  getGenericFormStatus,
  querySelectorAllDeep,
  simulateRealClick,
  waitFor,
} from './base';

/**
 * Generic Website & Custom Career Page Adapter
 *
 * Detects any normal website containing an interactive form or open application modal
 * (excluding header/search inputs) or career/job posting pages (`JobPosting` JSON-LD / career URL keywords).
 * Automatically clicks Apply / Apply Now / Register / Register Now buttons to open the form,
 * and enforces manual user submission.
 */
export class GenericATSAdapter extends BaseATSAdapter {
  readonly platform: ATSPlatform = 'GENERIC';
  readonly displayName = 'Website Form';
  readonly supportsAutoSubmit = false;

  async detect(url: string, doc?: Document): Promise<boolean> {
    const lower = url.toLowerCase();
    const hasCareerUrlHint = /\/(job|jobs|career|careers|apply|position|opening|role|form|contact|register)\b/i.test(lower);

    if (!doc) {
      return hasCareerUrlHint;
    }

    const hasJobSchema = Array.from(
      doc.querySelectorAll('script[type="application/ld+json"]'),
    ).some((s) => (s.textContent || '').includes('JobPosting'));

    const realInputs = Array.from(
      doc.querySelectorAll('input:not([type="hidden"]):not([type="search"]):not([type="submit"]):not([type="button"]), textarea, select'),
    ).filter((el) => !el.closest('[role="search"], nav, header'));

    const hasApplyOrRegister = Boolean(findApplyOrRegisterButton(doc));
    return (
      hasJobSchema ||
      Boolean(findOpenApplicationModal(doc)) ||
      realInputs.length >= 2 ||
      hasApplyOrRegister ||
      (hasCareerUrlHint && (realInputs.length >= 1 || Boolean(doc.querySelector('h1'))))
    );
  }

  override getFormStatus(doc?: Document): FormStatusResult {
    return getGenericFormStatus(doc);
  }

  override triggerApply(doc?: Document): TriggerActionResult {
    if (!doc) return { triggered: false };
    if (getGenericFormStatus(doc).ready) return { triggered: true };
    const btn = findApplyOrRegisterButton(doc);
    if (!btn) return { triggered: false, error: 'Apply or Register button not found on page' };
    btn.scrollIntoView?.({ block: 'center' });
    simulateRealClick(btn);
    return { triggered: true };
  }

  override async prepareForm(doc?: Document): Promise<boolean> {
    if (!doc) return false;
    if (getGenericFormStatus(doc).ready) return true;
    const trigger = this.triggerApply(doc);
    if (!trigger.triggered) return false;
    await waitFor(doc, () => getGenericFormStatus(doc).ready, 3500);
    return getGenericFormStatus(doc).ready;
  }

  override triggerNextStep(doc?: Document): TriggerActionResult {
    if (!doc) return { triggered: false };
    const status = getGenericFormStatus(doc);
    if (!status.ready) return { triggered: false };
    if (status.atFinalReview) return { triggered: false, atFinalReview: true };
    const scope = findOpenApplicationModal(doc) ?? (doc.querySelector('main form, form, main') ?? doc.body);
    const nextBtn = querySelectorAllDeep(scope, 'button, [role="button"]').find((b) => {
      if (b.closest('[role="search"], header, nav')) return false;
      if ((b as HTMLButtonElement).disabled || b.getAttribute('aria-disabled') === 'true') return false;
      const txt = (b.textContent || b.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
      if (/\bsubmit\b/i.test(txt)) return false;
      return /^(save\s*(?:&|and)\s*continue|next|continue|proceed|review)$/i.test(txt);
    });
    if (!nextBtn) return { triggered: false };
    nextBtn.scrollIntoView?.({ block: 'center' });
    simulateRealClick(nextBtn);
    return { triggered: true };
  }

  override async detectForm(doc?: Document, inspectOptions = false): Promise<FormSchema> {
    const schema = await super.detectForm(doc, inspectOptions);
    const filteredFields = schema.fields.filter((f) => {
      const l = `${f.label} ${f.name}`.toLowerCase();
      return f.type !== 'text' || !l.includes('search');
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
