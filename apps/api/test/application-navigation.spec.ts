import { focusVerificationTab, isApplicationClick, openApplicationForm, waitForApplicationReceipt, waitForManualVerification, waitForNextStep, type PageState } from '../../extension/src/lib/wait';
import { applicationSubmitBlocker, submitPageRequest } from '../../extension/src/lib/application-submit';

const state = (stepSignature: string, extra: Partial<PageState> = {}): PageState => ({
  status: { ready: true, stepSignature },
  quietMs: 300,
  loaded: true,
  busy: false,
  sameFields: false,
  ...extra,
});

describe('application step navigation', () => {
  const globalState = globalThis as unknown as Record<string, unknown>;
  const originalChrome = globalState.chrome;
  const sendMessage = jest.fn();

  beforeEach(() => {
    jest.useFakeTimers();
    sendMessage.mockReset();
    globalState.chrome = { tabs: { sendMessage } };
  });

  afterEach(() => {
    jest.useRealTimers();
    if (originalChrome === undefined) delete globalState.chrome;
    else globalState.chrome = originalChrome;
  });

  it('waits while the site saves and returns the final section for another fill pass', async () => {
    sendMessage.mockResolvedValueOnce(state('saving', { busy: true, sameFields: true }))
      .mockResolvedValue(state('screening', { status: { ready: true, atFinalReview: true, stepSignature: 'screening' } }));
    const waiting = waitForNextStep(1, { previousSignature: 'contact' });
    await jest.advanceTimersByTimeAsync(1000);
    await expect(waiting).resolves.toMatchObject({ advanced: true, atFinalReview: true });
    expect(sendMessage).toHaveBeenCalledTimes(2);
  });

  it.each([true, false])('returns an open form with active verification to the fill flow (fresh tab: %s)', async (freshTab) => {
    sendMessage.mockResolvedValue(state('contact', { verificationRequired: true, documentUrl: 'https://careers.example.org/apply' }));
    const onVerification = jest.fn(async () => true);
    const trigger = jest.fn(async () => ({ triggered: true }));
    await expect(openApplicationForm(1, { trigger, freshTab, onVerification })).resolves.toEqual({ ready: true, triggered: false });
    expect(trigger).not.toHaveBeenCalled();
    expect(onVerification).not.toHaveBeenCalled();
  });

  it('returns to the fill flow after Apply opens a form with verification', async () => {
    sendMessage.mockResolvedValueOnce(state('posting', { status: { ready: false, stepSignature: 'posting' } }))
      .mockResolvedValue(state('contact', { verificationRequired: true, documentUrl: 'https://careers.example.org/apply' }));
    const onVerification = jest.fn(async () => true);
    const trigger = jest.fn(async () => ({ triggered: true }));
    await expect(openApplicationForm(1, { trigger, onVerification })).resolves.toEqual({ ready: true, triggered: true });
    expect(trigger).toHaveBeenCalledTimes(1);
    expect(onVerification).not.toHaveBeenCalled();
  });

  it('waits for verification when the site has not exposed the application form', async () => {
    const documentUrl = 'https://careers.example.org/apply';
    sendMessage.mockResolvedValue(state('gate', { status: { ready: false, stepSignature: 'gate' }, verificationRequired: true, documentUrl }));
    const trigger = jest.fn(async () => ({ triggered: true }));
    const onVerification = jest.fn(async () => false);
    await expect(openApplicationForm(1, { trigger, onVerification })).resolves.toMatchObject({ ready: false, triggered: false });
    expect(onVerification).toHaveBeenCalledWith(documentUrl);
    expect(trigger).not.toHaveBeenCalled();
  });

  it('lets autofill handle a newly loaded section before verification', async () => {
    sendMessage.mockResolvedValue(state('questions', { verificationRequired: true, documentUrl: 'https://careers.example.org/apply' }));
    const onVerification = jest.fn(async () => true);
    await expect(waitForNextStep(1, { previousSignature: 'contact', onVerification })).resolves.toMatchObject({ advanced: true });
    expect(onVerification).not.toHaveBeenCalled();
  });

  it('returns the site validation error and leaves the applicant on the same section', async () => {
    sendMessage.mockResolvedValue(state('contact', { status: { ready: true, stepSignature: 'contact', error: 'A valid phone number is required.' } }));
    const waiting = waitForNextStep(1, { previousSignature: 'contact' });
    await jest.advanceTimersByTimeAsync(1000);
    await expect(waiting).resolves.toMatchObject({ advanced: false, error: 'A valid phone number is required.' });
  });

  it('identifies click actions whose message must not be retried after a navigation', () => {
    expect(['TRIGGER_APPLY', 'TRIGGER_NEXT_STEP', 'SUBMIT_PAGE'].every((type) => isApplicationClick({ type }))).toBe(true);
    expect(isApplicationClick({ type: 'INSPECT_PAGE' })).toBe(false);
  });

  it('checks a receipt after the submit redirect without sending another submit message', async () => {
    sendMessage.mockResolvedValueOnce(state('receipt')).mockResolvedValueOnce({ confirmed: true });
    await expect(waitForApplicationReceipt(1)).resolves.toBe(true);
    expect(sendMessage.mock.calls.map(([, message]) => message.type)).toEqual(['PAGE_STATE', 'APPLICATION_RECEIPT']);
  });

  it('only polls for visible completion and resumes after the employer clears the challenge', async () => {
    const documentUrl = 'https://careers.example.org/apply';
    sendMessage.mockResolvedValueOnce(state('questions', { documentUrl, verificationRequired: true }))
      .mockResolvedValue(state('questions', { documentUrl, verificationRequired: false }));
    const waiting = waitForManualVerification(1, { documentUrl });
    await jest.advanceTimersByTimeAsync(2000);
    await expect(waiting).resolves.toBe(true);
    expect(sendMessage.mock.calls.map(([, message]) => message.type)).toEqual(['PAGE_STATE', 'PAGE_STATE']);
  });

  it('gives a cancelable side-panel run more than two minutes to complete verification', async () => {
    const documentUrl = 'https://careers.example.org/apply';
    const run = new AbortController();
    sendMessage.mockResolvedValue(state('questions', { documentUrl, verificationRequired: true }));
    const waiting = waitForManualVerification(1, { documentUrl, signal: run.signal });
    await jest.advanceTimersByTimeAsync(121000);
    sendMessage.mockResolvedValue(state('questions', { documentUrl, verificationRequired: false }));
    await jest.advanceTimersByTimeAsync(2000);
    await expect(waiting).resolves.toBe(true);
    expect(new Set(sendMessage.mock.calls.map(([, message]) => message.type))).toEqual(new Set(['PAGE_STATE']));
  });

  it('stops a cancelable batch even after waiting more than two minutes', async () => {
    const documentUrl = 'https://careers.example.org/apply';
    const shouldStop = jest.fn(() => false);
    sendMessage.mockResolvedValue(state('questions', { documentUrl, verificationRequired: true }));
    const waiting = waitForManualVerification(1, { documentUrl, shouldStop });
    await jest.advanceTimersByTimeAsync(121000);
    const checks = shouldStop.mock.calls.length;
    shouldStop.mockReturnValue(true);
    await jest.advanceTimersByTimeAsync(2000);
    await expect(waiting).resolves.toBe(false);
    expect(shouldStop).toHaveBeenCalledTimes(checks + 1);
  });

  it('brings the tracked verification tab forward without sending a page action', async () => {
    const url = 'https://careers.example.org/apply?job=1';
    const updateTab = jest.fn(async () => undefined);
    const updateWindow = jest.fn(async () => undefined);
    globalState.chrome = {
      tabs: { get: jest.fn(async () => ({ url: url + '#verification', windowId: 3 })), update: updateTab, sendMessage },
      windows: { update: updateWindow },
    };
    await focusVerificationTab({ tabId: 5, documentUrl: url });
    expect(updateTab).toHaveBeenCalledWith(5, { active: true });
    expect(updateWindow).toHaveBeenCalledWith(3, { focused: true });
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('declines to focus a tab that has navigated to a different job', async () => {
    const update = jest.fn();
    globalState.chrome = {
      tabs: { get: jest.fn(async () => ({ url: 'https://careers.example.org/apply?job=2', windowId: 3 })), update },
      windows: { update },
    };
    await expect(focusVerificationTab({ tabId: 5, documentUrl: 'https://careers.example.org/apply?job=1' })).rejects.toThrow('moved');
    expect(update).not.toHaveBeenCalled();
  });

  it.each([true, false])('stops after navigation away with verificationRequired=%s', async (verificationRequired) => {
    sendMessage.mockResolvedValueOnce(state('another-form', { documentUrl: 'https://other.example.org/apply', verificationRequired }));
    await expect(waitForManualVerification(1, { documentUrl: 'https://careers.example.org/apply' })).resolves.toBe(false);
  });

  it('returns to Continue on the current step when a challenge interrupted navigation', async () => {
    const documentUrl = 'https://careers.example.org/apply';
    sendMessage.mockResolvedValueOnce(state('questions', { documentUrl, verificationRequired: true }))
      .mockResolvedValueOnce(state('questions', { documentUrl, verificationRequired: false }));
    const onVerification = jest.fn(async () => true);
    await expect(waitForNextStep(1, { previousSignature: 'questions', onVerification }))
      .resolves.toMatchObject({ advanced: false, retryStep: true });
    expect(onVerification).toHaveBeenCalledWith(documentUrl);
    expect(sendMessage.mock.calls.map(([, message]) => message.type)).toEqual(['PAGE_STATE', 'PAGE_STATE']);
  });

  it('pins a submit request to the reached page and keeps missing required answers blocking', () => {
    expect(submitPageRequest({
      ready: true, stepSignature: 'review', platform: 'WORKDAY', documentUrl: 'https://careers.example.org/apply',
    })).toMatchObject({
      explicitUserApproval: true, expectedStepSignature: 'review', expectedPlatform: 'WORKDAY', expectedUrl: 'https://careers.example.org/apply',
    });
    expect(applicationSubmitBlocker({
      platform: 'WORKDAY', totalFields: 2, filledCount: 1, details: [], warnings: [], missingFields: ['Required consent'],
    }, true)).toContain('Required consent');
  });
});
