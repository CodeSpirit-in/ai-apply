import type { ATSPlatform, AutomationMode, FillResult, FormStatusResult } from '@applypilot/shared-types';

export interface ApplicationStepStatus extends FormStatusResult {
  platform?: ATSPlatform;
  documentUrl?: string;
  verificationRequired?: boolean;
}

export function submitPageRequest(step: ApplicationStepStatus, mode: AutomationMode = 'RESTRICTED_AUTOMATION') {
  return {
    type: 'SUBMIT_PAGE' as const,
    mode,
    explicitUserApproval: true,
    expectedStepSignature: step.stepSignature,
    expectedPlatform: step.platform,
    expectedUrl: step.documentUrl,
  };
}

/** Missing required information always blocks automatic submission, even if review items are allowed. */
export function applicationSubmitBlocker(result: FillResult | null, allowReview: boolean): string | undefined {
  if (result?.warnings.some((warning) => /captcha|verification detected/i.test(warning))) {
    return 'Complete verification on the employer’s page before submitting.';
  }
  if (result?.missingFields.length) {
    return 'Complete required fields before submitting: ' + [...new Set(result.missingFields)].join(', ');
  }
  if (!allowReview && result?.details.some((field) => field.status === 'NEEDS_REVIEW')) {
    return 'Review the highlighted answers, then submit when they are ready.';
  }
}
