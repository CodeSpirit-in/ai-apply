/**
 * Temporary MV3 MAIN-world guard for native browser `window.alert` and `window.confirm` popups
 * triggered during user-initiated autofill (e.g., Keka's "Skill already added" alert or an ATS
 * "Autofill form from uploaded resume?" confirm prompt).
 *
 * Strictly scoped:
 * - Ref-counted and restored in a `finally` block right after autofill completes.
 * - Only acknowledges benign upload/parse/autofill/duplicate notices.
 * - Never auto-accepts destructive, submission, auth, legal-consent, or CAPTCHA dialogs.
 * - Uses standard `chrome.scripting.executeScript` (no remote code, no eval).
 */
export interface HandledNativeDialog {
  kind: 'alert' | 'confirm';
  message: string;
  accepted: boolean;
}

function installNativeDialogGuardInMain(): void {
  const w = window as unknown as {
    __jobspiritDialogGuardDepth?: number;
    __jobspiritOrigAlert?: typeof window.alert;
    __jobspiritOrigConfirm?: typeof window.confirm;
    __jobspiritDialogLog?: HandledNativeDialog[];
  };
  if (typeof w.__jobspiritDialogGuardDepth === 'number' && w.__jobspiritDialogGuardDepth > 0) {
    w.__jobspiritDialogGuardDepth += 1;
    return;
  }

  w.__jobspiritOrigAlert = window.alert.bind(window);
  w.__jobspiritOrigConfirm = window.confirm.bind(window);
  w.__jobspiritDialogLog = [];
  w.__jobspiritDialogGuardDepth = 1;

  const UNSAFE =
    /\b(delete\s+(?:your\s+)?account|withdraw\s+(?:your\s+)?application|logout|log\s*out|sign\s*out|discard\s+(?:changes|draft|application)|submit\s+(?:your\s+)?application|final\s+submit|confirm\s+submission|captcha|verify\s+you\s+are\s+human|not\s+a\s+robot|terms\s+(?:and|&)\s+conditions|privacy\s+policy|payment|credit\s*card)\b/i;
  const BENIGN_ALERT =
    /\b(resume|cv|upload(?:ed|ing)?|attach(?:ed|ment)?|pars(?:e|ed|ing)|autofill|auto[\s-]?fill|pre[\s-]?fill|populat(?:e|ed|ing)|extract(?:ed|ing)?|skill\s+already|already\s+(?:added|exists?|selected|uploaded)|duplicate|file\s+(?:has\s+been\s+)?(?:uploaded|attached|added)|successfully|fields?\s+(?:updated|filled|populated))\b/i;
  const SAFE_UPLOAD_CONFIRM =
    /\b(resume|cv|upload(?:ed|ing)?|pars(?:e|ed|ing)|autofill|auto[\s-]?fill|pre[\s-]?fill|populat(?:e|ed|ing)|extract(?:ed|ing)?|use\s+(?:this\s+)?resume|fill\s+(?:the\s+)?form|overwrite|replace\s+(?:existing|current|previous|the)\s+(?:data|details|fields|form|information))\b/i;

  window.alert = (message?: unknown) => {
    const text = String(message ?? '').replace(/\s+/g, ' ').trim();
    if (text && !UNSAFE.test(text) && BENIGN_ALERT.test(text)) {
      w.__jobspiritDialogLog?.push({ kind: 'alert', message: text.slice(0, 200), accepted: true });
      return;
    }
    w.__jobspiritOrigAlert?.(message);
  };

  window.confirm = (message?: string) => {
    const text = String(message ?? '').replace(/\s+/g, ' ').trim();
    if (text && !UNSAFE.test(text) && SAFE_UPLOAD_CONFIRM.test(text)) {
      w.__jobspiritDialogLog?.push({ kind: 'confirm', message: text.slice(0, 200), accepted: true });
      return true;
    }
    return w.__jobspiritOrigConfirm ? w.__jobspiritOrigConfirm(message) : false;
  };
}

function removeNativeDialogGuardInMain(): HandledNativeDialog[] {
  const w = window as unknown as {
    __jobspiritDialogGuardDepth?: number;
    __jobspiritOrigAlert?: typeof window.alert;
    __jobspiritOrigConfirm?: typeof window.confirm;
    __jobspiritDialogLog?: HandledNativeDialog[];
  };
  const log = Array.isArray(w.__jobspiritDialogLog) ? [...w.__jobspiritDialogLog] : [];
  if (!w.__jobspiritDialogGuardDepth || w.__jobspiritDialogGuardDepth <= 1) {
    if (w.__jobspiritOrigAlert) window.alert = w.__jobspiritOrigAlert;
    if (w.__jobspiritOrigConfirm) window.confirm = w.__jobspiritOrigConfirm;
    delete w.__jobspiritOrigAlert;
    delete w.__jobspiritOrigConfirm;
    delete w.__jobspiritDialogLog;
    w.__jobspiritDialogGuardDepth = 0;
  } else {
    w.__jobspiritDialogGuardDepth -= 1;
  }
  return log;
}

/**
 * Wraps an autofill operation so native `window.alert` / `window.confirm` popups from upload/parse
 * notices do not freeze the tab or leave the rest of the form unfilled.
 */
export async function withNativeDialogGuard<T>(
  tabId: number,
  run: () => Promise<T>,
): Promise<{ result: T; dialogs: HandledNativeDialog[] }> {
  const canInject = typeof chrome !== 'undefined' && Boolean(chrome.scripting?.executeScript);
  if (canInject) {
    await chrome.scripting
      .executeScript({
        target: { tabId, frameIds: [0] },
        world: 'MAIN',
        func: installNativeDialogGuardInMain,
      })
      .catch(() => undefined);
  }
  let result!: T;
  let dialogs: HandledNativeDialog[] = [];
  try {
    result = await run();
  } finally {
    if (canInject) {
      const removed = await chrome.scripting
        .executeScript({
          target: { tabId, frameIds: [0] },
          world: 'MAIN',
          func: removeNativeDialogGuardInMain,
        })
        .catch(() => []);
      const first = removed?.[0]?.result;
      if (Array.isArray(first)) dialogs = first;
    }
  }
  return { result, dialogs };
}
