import type { FillResult, FormField } from '@applypilot/shared-types';

export interface UnansweredField {
  id: string;
  label: string;
  reason: string;
}

export interface FormMappingResult {
  mappedValues: Record<string, string>;
  unanswered?: UnansweredField[];
}

export const canMapField = (field: FormField) =>
  field.type !== 'file' && field.label.trim().length >= 2 &&
  !/captcha|\b(?:otp|verification code)\b/i.test([field.label, field.name, field.id].join(' '));

export function explainMissingAnswers(result: FillResult, unanswered: UnansweredField[]): FillResult {
  if (!unanswered.length) return result;
  const reasons = new Map(unanswered.map((field) => [field.id, field]));
  return {
    ...result,
    details: result.details.map((detail) => {
      const unanswered = reasons.get(detail.fieldId);
      return detail.status === 'MISSING_DATA' && unanswered?.label === detail.label
        ? { ...detail, reason: unanswered.reason }
        : detail;
    }),
  };
}

/** Keep the previous completed sections intact while a step may still need to be retried. */
export function appendStepFill(previous: FillResult | null, step: FillResult): FillResult {
  if (!previous) return step;
  return {
    ...step,
    filledCount: previous.filledCount + step.filledCount,
    totalFields: previous.totalFields + step.totalFields,
    details: [...previous.details, ...step.details],
    missingFields: [...previous.missingFields, ...step.missingFields],
    warnings: [...previous.warnings, ...step.warnings],
  };
}
