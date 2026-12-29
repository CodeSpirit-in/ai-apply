import type {
  ATSPlatform,
  FormField,
  FormFieldType,
  FormSchema,
  FormStatusResult,
  JobDetails,
  StepAdvanceResult,
  TriggerActionResult,
} from '@applypilot/shared-types';
import {
  BaseATSAdapter,
  closeDropdown,
  clickApplicationAction,
  extractRadioGroupInfo,
  fallbackFieldId,
  inferSemanticKey,
  isManualVerificationControl,
  isUnseenTextControl,
  isRendered,
  isClickableSubmit,
  lengthLimit,
  detectFormSection,
  openDropdownAndReadOptions,
  querySelectorAllDeep,
  querySelectorDeep,
  rememberElement,
  resolveElementLabel,
  simulateRealClick,
  waitFor,
} from './base';

function isHtmlElement(el: unknown): el is HTMLElement {
  return Boolean(
    el &&
      typeof el === 'object' &&
      (typeof HTMLElement !== 'undefined' ? el instanceof HTMLElement : 'tagName' in el),
  );
}

function isElementVisible(el: Element): boolean {
  if (!isHtmlElement(el)) return false;
  if (!isRendered(el)) return false;
  if (el.hasAttribute?.('hidden') || el.getAttribute?.('aria-hidden') === 'true') return false;
  const style = el.ownerDocument?.defaultView?.getComputedStyle?.(el);
  if (style && (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0')) {
    return false;
  }
  const maybeCheck = el.checkVisibility;
  if (typeof maybeCheck === 'function') {
    try {
      if (!maybeCheck.call(el)) return false;
    } catch {
      // Ignore unsupported options/mock environments
    }
  }
  return true;
}

function findEasyApplyModal(doc: Document): HTMLElement | null {
  const direct = querySelectorDeep(
    doc,
    '[data-test-modal-id="easy-apply-modal"], .jobs-easy-apply-modal, .artdeco-modal.jobs-easy-apply-modal, [data-test-modal][role="dialog"]',
  );
  if (direct && isHtmlElement(direct) && isElementVisible(direct)) return direct;

  const dialogs = querySelectorAllDeep(
    doc,
    '.artdeco-modal[role="dialog"], [role="dialog"], [aria-modal="true"], dialog[open], dialog, .artdeco-modal',
  );
  for (const dialog of dialogs) {
    if (!isHtmlElement(dialog) || !isElementVisible(dialog)) continue;

    const header = dialog.querySelector('h1, h2, h3, .artdeco-modal__header, [class*="header"]')?.textContent?.trim() || '';
    const text = (dialog.textContent || '').replace(/\s+/g, ' ').trim();
    const hasFormFields = Boolean(querySelectorAllDeep(dialog, 'input, select, textarea').length);
    const hasEasyApplyControls = Boolean(
      dialog.querySelector(
        '.jobs-easy-apply-content, button[data-easy-apply-next-button], button[aria-label*="Continue to next step" i], button[aria-label*="Review your application" i], button[aria-label*="Submit application" i], input[id*="jobs-document-upload"]',
      ),
    );
    const hasApplyCopy =
      /\bapply to\b/i.test(header) ||
      /\bapply to\b/i.test(text.slice(0, 120)) ||
      (hasFormFields && /\b(contact info|phone country code|upload resume|additional questions|submit application)\b/i.test(text));

    if (hasEasyApplyControls || hasApplyCopy) {
      return dialog;
    }
    const rect = dialog.getBoundingClientRect?.();
    if (rect && (rect.width < 180 || rect.height < 120)) continue;
    if (hasFormFields && !/\b(messaging|search|cookie|try premium|filter)\b/i.test(text.slice(0, 140))) {
      return dialog;
    }
  }
  return null;
}

function findEasyApplyButton(doc: Document): HTMLElement | null {
  const isExcluded = (el: Element): boolean =>
    Boolean(
      el.closest(
        '.search-reusables__filter-bar, .search-reusables__filter-list, [data-test-reusables-filters], .jobs-search-results-list, .scaffold-layout__list, [data-results-list-top-scroll-sentinel], nav, header',
      ) ||
        /searchFilter/i.test(el.getAttribute('id') || '') ||
        /\bfilter\b/i.test(el.getAttribute('aria-label') || '') ||
        el.classList.contains('search-reusables__filter-pill-button'),
    );

  const isDisabled = (el: Element) =>
    Boolean((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true');

  const isEasyApplyMatch = (el: Element): boolean => {
    const aria = (el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
    const rawTxt = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (/\beasy\s*apply\b/i.test(aria)) return true;
    if (rawTxt.length <= 50 && /\beasy\s*apply\b/i.test(rawTxt)) return true;
    // LinkedIn SDUI split-pane sometimes renders aria-label="Apply to <role> at <company>" on the top-card button
    if (
      /^apply\s+to\s+/i.test(aria) &&
      (el.hasAttribute('data-live-test-job-apply-button') || el.classList.contains('jobs-apply-button'))
    ) {
      return true;
    }
    return false;
  };

  const prioritySelectors = [
    '.jobs-s-apply button[aria-label*="Easy Apply" i]',
    '.jobs-apply-button--top-card button',
    'button.jobs-apply-button[aria-label*="Easy Apply" i]',
    'button[data-live-test-job-apply-button]',
    'a[data-live-test-job-apply-button]',
    '[data-sdui-component*="apply" i] button, [data-sdui-component*="apply" i] a',
    'a[href*="/apply/"][aria-label*="Easy Apply" i]',
    'a[href*="easyApply" i]',
    'a[aria-label*="Easy Apply" i]',
    '[data-view-name="job-apply-button"]',
    '.jobs-search__job-details button.jobs-apply-button',
    '.jobs-details__main-content button.jobs-apply-button',
    '.scaffold-layout__detail button.jobs-apply-button',
    'button.jobs-apply-button',
  ];

  for (const sel of prioritySelectors) {
    const candidates = querySelectorAllDeep(doc, sel);
    for (const c of candidates) {
      if (!isHtmlElement(c) || isExcluded(c) || !isElementVisible(c) || isDisabled(c)) continue;
      if (isEasyApplyMatch(c)) return c;
    }
  }

  // Split-pane & Shadow DOM fallback: search the right-hand job details pane FIRST, then main/doc.
  const searchRoots: Array<Element | Document> = [];
  const detailPane = doc.querySelector(
    '.jobs-search__job-details, .jobs-details__main-content, .scaffold-layout__detail, .job-view-layout, [class*="job-details" i], [class*="scaffold-layout__detail" i]',
  );
  if (detailPane) searchRoots.push(detailPane);
  const mainEl = doc.querySelector('main');
  if (mainEl && mainEl !== detailPane) searchRoots.push(mainEl);
  searchRoots.push(doc);

  for (const root of searchRoots) {
    const allInteractive = querySelectorAllDeep(root, 'button, a, [role="button"]');
    const hit = allInteractive.find((btn): btn is HTMLElement => {
      if (!isHtmlElement(btn) || isExcluded(btn) || !isElementVisible(btn) || isDisabled(btn)) return false;
      return isEasyApplyMatch(btn);
    });
    if (hit) return hit;
  }
  return null;
}

function findLinkedInNextButton(modal: HTMLElement): HTMLElement | null {
  const direct = querySelectorAllDeep(
    modal,
    'button[data-easy-apply-next-button], button[aria-label*="Continue to next step" i], button[aria-label*="Review your application" i], button[aria-label*="Next step" i]',
  ).find((b) => isHtmlElement(b) && isElementVisible(b) && !(b as HTMLButtonElement).disabled && b.getAttribute('aria-disabled') !== 'true');
  if (direct) return direct as HTMLElement;

  return (
    (querySelectorAllDeep(modal, 'button, [role="button"]').find((b) => {
      if (!isHtmlElement(b) || !isElementVisible(b)) return false;
      if ((b as HTMLButtonElement).disabled || b.getAttribute('aria-disabled') === 'true') return false;
      const aria = (b.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
      const txt = (b.textContent || '').replace(/\s+/g, ' ').trim();
      return (
        /^(next|continue|review|continue to next step|review your application)$/i.test(txt) ||
        /^(continue to next step|review your application|next step|next|review)$/i.test(aria)
      );
    }) as HTMLElement | undefined) ?? null
  );
}

function getModalStepSignature(modal: HTMLElement): string {
  const heading =
    modal.querySelector('h2, h3, .jobs-easy-apply-form-section__grouping, .t-16.t-bold')?.textContent?.trim() || '';
  const ids = Array.from(modal.querySelectorAll('input, textarea, select'))
    .filter(isRendered)
    .map((el) => {
      const owner = el.ownerDocument ?? modal.ownerDocument;
      const id = el.getAttribute('id') || el.getAttribute('name') || el.tagName;
      return owner ? id + ':' + resolveElementLabel(el, owner) : id;
    })
    .join('|');
  const submitBtn = modal.querySelector('button[aria-label*="Submit application"]') ? 'SUBMIT' : '';
  return `${heading}::${ids}::${submitBtn}`;
}

/**
 * LinkedIn Assistance Adapter
 *
 * Detection:
 *  - URLs matching `linkedin.com/jobs/*` or active Easy Apply modal.
 * Form Detection & Automation:
 *  - Scopes DOM scanning strictly to LinkedIn's Easy Apply modal so search filter pills are never touched.
 *  - Automatically clicks "Easy Apply" when user runs autofill, walks multi-step Next/Review screens,
 *    and stops at Final Review ("Submit application") for explicit human submission.
 */
export class LinkedInAdapter extends BaseATSAdapter {
  readonly platform: ATSPlatform = 'LINKEDIN';
  readonly displayName = 'LinkedIn';
  readonly supportsAutoSubmit = true;

  async detect(url: string, doc?: Document): Promise<boolean> {
    const lower = url.toLowerCase();
    // Never hijack non-LinkedIn websites that happen to have a generic [role="dialog"] application modal!
    if (!lower.includes('linkedin.com')) return false;
    if (lower.includes('linkedin.com/jobs')) return true;
    if (doc) {
      return Boolean(findEasyApplyModal(doc));
    }
    return false;
  }

  override getFormStatus(doc?: Document): FormStatusResult {
    if (!doc) return { ready: false, stepSignature: 'no-doc' };
    const modal = findEasyApplyModal(doc);
    if (!modal) {
      return { ready: false, stepSignature: 'no-modal' };
    }
    const submitBtn = Array.from(modal.querySelectorAll('button')).find((b) => {
      if (!isElementVisible(b)) return false;
      const aria = b.getAttribute('aria-label') || '';
      const txt = b.textContent?.trim() || '';
      return /submit application/i.test(aria) || /^submit application$/i.test(txt);
    });
    const errorEl = modal.querySelector(
      '.artdeco-inline-feedback--error .artdeco-inline-feedback__message, [data-test-form-element-error-messages]',
    );
    const hasInputs = Boolean(modal.querySelector('input, select, textarea, button'));
    return {
      ready: hasInputs,
      stepSignature: getModalStepSignature(modal),
      atFinalReview: Boolean(submitBtn),
      error: errorEl?.textContent?.trim() || undefined,
    };
  }

  override triggerApply(doc?: Document): TriggerActionResult {
    if (!doc) return { triggered: false };
    if (findEasyApplyModal(doc)) return { triggered: true };
    const details = doc.querySelector('.jobs-search__job-details, .jobs-details__main-content, .scaffold-layout__detail, .job-view-layout');
    const external = details && Array.from(details.querySelectorAll<HTMLAnchorElement>('a[href]')).find((link) => {
      if (!isElementVisible(link) || link.closest('nav, header') || !/^apply(?: now| on company (?:site|website))?$/i.test((link.getAttribute('aria-label') || link.textContent || '').trim())) return false;
      return link.protocol === 'https:' && (link.origin !== doc.location?.origin || /^\/jobs\/view\/externalApply\//i.test(link.pathname));
    });
    const btn = findEasyApplyButton(doc) ?? external;
    if (!btn) return { triggered: false, error: 'Open Easy Apply or the employer’s external application on the selected posting.' };

    clickApplicationAction(btn);
    return { triggered: true };
  }

  override triggerNextStep(doc?: Document): TriggerActionResult {
    if (!doc) return { triggered: false };
    const status = this.getFormStatus(doc);
    if (!status.ready) return { triggered: false };
    if (status.atFinalReview) return { triggered: false, atFinalReview: true };

    const modal = findEasyApplyModal(doc);
    if (!modal) return { triggered: false };
    const nextBtn = findLinkedInNextButton(modal);
    if (!nextBtn) return { triggered: false, error: status.error ?? 'LinkedIn’s Next or Review button is unavailable. Check the current answers.' };

    nextBtn.scrollIntoView?.({ block: 'center' });
    simulateRealClick(nextBtn);
    return { triggered: true };
  }

  protected override finalSubmitControl(doc: Document): HTMLElement | null {
    const modal = findEasyApplyModal(doc);
    const status = this.getFormStatus(doc);
    if (!modal || !status.atFinalReview || status.error || findLinkedInNextButton(modal)) return null;
    const candidates = querySelectorAllDeep(modal, 'button').filter((button) =>
      /^(?:submit application)$/i.test((button.getAttribute('aria-label') || button.textContent || '').trim()) && isClickableSubmit(button));
    return candidates.length === 1 ? candidates[0] as HTMLElement : null;
  }

  override async prepareForm(doc?: Document): Promise<boolean> {
    if (!doc) return false;
    if (findEasyApplyModal(doc)) return true;

    const trigger = this.triggerApply(doc);
    if (!trigger.triggered) return false;

    const readyCheck = () =>
      Boolean(
        findEasyApplyModal(doc)?.querySelector(
          'input, select, textarea, button[data-easy-apply-next-button], button[aria-label*="next" i], button[aria-label*="review" i], button[aria-label*="submit" i]',
        ),
      );

    // First wait for split-pane Easy Apply modal to render; if still closed after ~1.2s, retry clicking inner span.
    const openedFast = await waitFor(doc, readyCheck, 1200);
    if (openedFast) return true;
    const retryBtn = findEasyApplyButton(doc);
    if (retryBtn && !findEasyApplyModal(doc)) {
      const inner = retryBtn.querySelector?.('span');
      simulateRealClick(inner ?? retryBtn);
    }
    await waitFor(doc, readyCheck, 3500);
    return Boolean(findEasyApplyModal(doc));
  }

  async extractJobDetails(url: string, doc?: Document): Promise<JobDetails> {
    const idMatch = url.match(/jobs\/view\/(\d+)/) || url.match(/currentJobId=(\d+)/);
    const detailRoot =
      doc?.querySelector(
        '.jobs-search__job-details, .jobs-details__main-content, .job-details-jobs-unified-top-card__container--two-pane, .job-view-layout',
      ) ?? doc;

    let title =
      detailRoot
        ?.querySelector(
          '.job-details-jobs-unified-top-card__job-title h1, .job-details-jobs-unified-top-card__job-title a, .job-details-jobs-unified-top-card__job-title, .jobs-unified-top-card__job-title, h1.t-24, [class*="job-title"] a, [class*="job-title"] h1, [class*="job-title"] h2',
        )
        ?.textContent?.replace(/\s+/g, ' ')
        .trim() || '';

    let companyName =
      detailRoot
        ?.querySelector(
          '.job-details-jobs-unified-top-card__company-name a, .job-details-jobs-unified-top-card__company-name, .jobs-unified-top-card__company-name a, .jobs-unified-top-card__company-name, [data-test-company-name], .topcard__org-name-link',
        )
        ?.textContent?.replace(/\s+/g, ' ')
        .trim() || '';

    // Reliable fallback from Easy Apply button aria-label, company link, or tab title ("Software Engineer | CallKaro AI | LinkedIn")
    if (doc) {
      const easyBtn = findEasyApplyButton(doc);
      const aria = easyBtn?.getAttribute('aria-label') || '';
      const ariaMatch = aria.match(/Easy Apply to (.+?) at (.+?)$/i);
      if (ariaMatch) {
        if (!title) title = ariaMatch[1].trim();
        if (!companyName) companyName = ariaMatch[2].trim();
      }
      if (!companyName) {
        const companyLink = detailRoot?.querySelector('a[href*="/company/"]')?.textContent?.replace(/\s+/g, ' ').trim();
        if (companyLink && companyLink.length < 100) companyName = companyLink;
      }
      const modalHeader = findEasyApplyModal(doc)?.querySelector('h2, .artdeco-modal__header')?.textContent || '';
      const applyToMatch = modalHeader.match(/Apply to (.+)/i);
      if (!companyName && applyToMatch) {
        companyName = applyToMatch[1].trim();
      }
      if ((!title || !companyName) && typeof doc.title === 'string' && doc.title.includes('|')) {
        const parts = doc.title
          .replace(/^\(\d+\)\s*/, '')
          .split('|')
          .map((s) => s.trim())
          .filter(Boolean);
        if (parts.length >= 3 && /linkedin/i.test(parts[parts.length - 1])) {
          if (!title) title = parts[0];
          if (!companyName) companyName = parts[1];
        } else if (parts.length === 2 && /linkedin/i.test(parts[1]) && !title) {
          title = parts[0];
        }
      }
    }

    const location =
      detailRoot
        ?.querySelector(
          '.job-details-jobs-unified-top-card__tertiary-description-container span, .job-details-jobs-unified-top-card__bullet, .topcard__flavor--bullet',
        )
        ?.textContent?.replace(/\s+/g, ' ')
        .trim() || undefined;
    const description =
      detailRoot
        ?.querySelector('#job-details, .jobs-description__content, .jobs-box__html-content, .description__text')
        ?.textContent?.replace(/\s+/g, ' ')
        .trim() || `LinkedIn job captured from ${url}`;

    return {
      externalJobId: idMatch?.[1],
      companyName: companyName || 'LinkedIn Company',
      title: title || 'LinkedIn Job',
      description,
      location,
      applicationUrl: url,
      sourcePlatform: 'LINKEDIN',
      metadata: { assistedModeOnly: true },
    };
  }

  override async detectForm(doc?: Document, inspectOptions = false): Promise<FormSchema> {
    if (!doc) {
      return super.detectForm(doc, inspectOptions);
    }

    const modal = findEasyApplyModal(doc);
    if (!modal) {
      return {
        platform: this.platform,
        fields: [],
        customQuestions: [],
        hasCaptcha: false,
        requiresAuth: false,
      };
    }

    const modalDoc = modal.ownerDocument || doc;
    const { hasCaptcha, requiresAuth } = this.detectCaptchaOrAuth(modalDoc);
    const scope = modal;
    const screenText = hasCaptcha ? undefined : (modal.textContent || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 4500);
    const elements = querySelectorAllDeep(scope, 'input, textarea, select') as HTMLElement[];
    if (!elements.some((el) => (el.getAttribute('type') || '').toLowerCase() === 'file')) {
      const portalFileInputs = querySelectorAllDeep(modalDoc, 'input[type="file"]') as HTMLElement[];
      const resumeFileInput =
        portalFileInputs.find((el) =>
          /resume|cv|document|upload|pdf|doc/i.test(
            `${el.getAttribute('id') || ''} ${el.getAttribute('name') || ''} ${el.getAttribute('accept') || ''}`,
          ),
        ) ?? (portalFileInputs.length === 1 ? portalFileInputs[0] : undefined);
      if (resumeFileInput) elements.push(resumeFileInput);
    }
    const fields: FormField[] = [];
    const customQuestions: FormField[] = [];
    const seen = new Set<string>();

    for (let idx = 0; idx < elements.length; idx++) {
      const el = elements[idx];
      const inputType = (el.getAttribute('type') || el.tagName.toLowerCase()).toLowerCase();
      if (['hidden', 'submit', 'button', 'reset', 'search'].includes(inputType)) continue;
      if (el.closest('[role="search"], .search-global-typeahead')) continue;

      if (isUnseenTextControl(el)) continue;
      const rawLabel = resolveElementLabel(el, modalDoc);
      if (isManualVerificationControl(el, rawLabel)) continue;

      if (inputType === 'radio') {
        const group = extractRadioGroupInfo(el as HTMLInputElement, modalDoc, scope);
        if (isManualVerificationControl(el, group.label)) continue;
        const radioKey = `radio:${group.groupKey}`;
        if (seen.has(radioKey)) continue;
        seen.add(radioKey);

        const liRadioId = `li-radio-${idx}`;
        el.setAttribute('data-applypilot-li', liRadioId);
        const semanticKey = inferSemanticKey(group.label, el.getAttribute('name') || group.groupKey, 'radio');
        const required =
          el.hasAttribute('required') ||
          el.getAttribute('aria-required') === 'true' ||
          Boolean(el.closest('fieldset')?.querySelector('[aria-required="true"], [class*="required"]'));

        const field: FormField = {
          id: group.groupKey,
          name: el.getAttribute('name') || group.groupKey,
          label: group.label,
          type: 'radio',
          required,
          options: group.options.length > 0 ? group.options : undefined,
          semanticKey,
          selectorHint: `[data-applypilot-li="${liRadioId}"]`,
        };
        rememberElement(field, el);
        fields.push(field);
        if (!semanticKey) customQuestions.push(field);
        continue;
      }

      const id = el.getAttribute('id') || el.getAttribute('name') || fallbackFieldId('li', idx, rawLabel);
      if (seen.has(id)) continue;
      seen.add(id);

      let label = rawLabel
        .replace(/\s*\*+\s*(?:Required)?$/i, '')
        .replace(/\s+Required$/i, '')
        .trim();
      if (label === 'Unnamed Field' || !label) {
        const wrapperLabel =
          el
            .closest('.fb-dash-form-element, .artdeco-text-input--container, .jobs-easy-apply-form-element')
            ?.querySelector('label, .fb-dash-form-element__label')
            ?.textContent?.replace(/\s+/g, ' ')
            .trim() ||
          el.parentElement?.querySelector('label, p, span')?.textContent?.replace(/\s*\*\s*$/, '').trim() ||
          el.parentElement?.parentElement?.querySelector('label')?.textContent?.replace(/\s*\*\s*$/, '').trim();
        if (wrapperLabel) label = wrapperLabel;
      }
      if (inputType === 'file' && (/unnamed/i.test(label) || /upload/i.test(id))) {
        label = 'Resume Upload';
      }

      const name = el.getAttribute('name') || id;
      const required =
        el.hasAttribute('required') ||
        el.getAttribute('aria-required') === 'true' ||
        Boolean(el.closest('.fb-dash-form-element')?.querySelector('[aria-required="true"], .fb-dash-form-element__label[aria-hidden]')) ||
        label.toLowerCase().includes('required');

      let type: FormFieldType = 'text';
      if (el.tagName.toLowerCase() === 'textarea') type = 'textarea';
      else if (el.tagName.toLowerCase() === 'select' || el.getAttribute('role') === 'combobox') type = 'select';
      else if (inputType === 'email') type = 'email';
      else if (inputType === 'tel') type = 'tel';
      else if (inputType === 'url') type = 'url';
      else if (inputType === 'number') type = 'number';
      else if (inputType === 'checkbox') type = 'checkbox';
      else if (inputType === 'file') type = 'file';

      // Skip promotional "Follow <Company>" checkbox inside footer of Easy Apply
      if (type === 'checkbox' && /^follow\s+/i.test(label)) continue;

      let options =
        el.tagName.toLowerCase() === 'select'
          ? Array.from((el as HTMLSelectElement).options)
              .map((o) => o.text.trim())
              .filter(Boolean)
          : undefined;

      const semanticKey = inferSemanticKey(label, name, type, detectFormSection(el));

      if (
        inspectOptions &&
        (el.getAttribute('role') === 'combobox' || el.getAttribute('role') === 'listbox') &&
        (!options || options.length === 0)
      ) {
        try {
          const { texts } = await openDropdownAndReadOptions(el, modalDoc);
          if (texts.length > 0) options = texts;
          await closeDropdown(el, modalDoc);
        } catch {
          // Non-interactive combobox
        }
      }

      const liStamp = `li-${idx}`;
      el.setAttribute('data-applypilot-li', liStamp);

      const field: FormField = {
        id,
        name,
        label,
        type,
        required,
        options,
        maxLength: lengthLimit(el),
        semanticKey,
        selectorHint: `[data-applypilot-li="${liStamp}"]`,
      };
      rememberElement(field, el);
      fields.push(field);
      if (!semanticKey) customQuestions.push(field);
    }

    return {
      platform: this.platform,
      screenText,
      fields,
      customQuestions,
      hasCaptcha,
      requiresAuth,
    };
  }

  override async advanceToNextStep(doc?: Document): Promise<StepAdvanceResult> {
    if (!doc) return { advanced: false };
    const modal = findEasyApplyModal(doc);
    if (!modal) return { advanced: false };

    const submitBtn = Array.from(modal.querySelectorAll('button')).find((b) => {
      if (!isElementVisible(b)) return false;
      const aria = b.getAttribute('aria-label') || '';
      const txt = b.textContent?.trim() || '';
      return /submit application/i.test(aria) || /^submit application$/i.test(txt);
    });
    if (submitBtn) {
      return { advanced: false, atFinalReview: true };
    }

    const nextBtn = findLinkedInNextButton(modal);

    if (!nextBtn) {
      return { advanced: false, atFinalReview: false };
    }

    const beforeSig = getModalStepSignature(modal);
    nextBtn.scrollIntoView?.({ block: 'center' });
    simulateRealClick(nextBtn);

    const result = await waitFor<StepAdvanceResult | null>(
      doc,
      () => {
        const live = findEasyApplyModal(doc);
        if (!live) return { advanced: false };
        const hasSubmitNow = Array.from(live.querySelectorAll('button')).some((b) => {
          if (!isElementVisible(b)) return false;
          const aria = b.getAttribute('aria-label') || '';
          const txt = b.textContent?.trim() || '';
          return /submit application/i.test(aria) || /^submit application$/i.test(txt);
        });
        if (hasSubmitNow) return { advanced: true, atFinalReview: true };
        if (getModalStepSignature(live) !== beforeSig) return { advanced: true, atFinalReview: false };
        const reason = live
          .querySelector('.artdeco-inline-feedback--error .artdeco-inline-feedback__message, [data-test-form-element-error-messages]')
          ?.textContent?.trim();
        return reason ? { advanced: false, atFinalReview: false, reason } : null;
      },
      2400,
    );
    if (result) return result;

    return { advanced: false, atFinalReview: false };
  }
}
