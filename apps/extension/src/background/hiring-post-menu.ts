export const HIRING_POST_MENU = 'jobspirit-hiring-post';
export const OUTREACH_CONTACT_MENU = 'jobspirit-outreach-contact';

function ensureMenu(id: string, options: chrome.contextMenus.UpdateProperties): void {
  const menus = chrome.contextMenus;
  if (!menus) return;
  // Reloading the same unpacked version can start a worker without installing a new version.
  menus.update(id, options, () => {
    if (chrome.runtime.lastError) menus.create({ id, ...options }, () => { void chrome.runtime.lastError; });
  });
}

export function ensureHiringPostMenu(): void {
  ensureMenu(HIRING_POST_MENU, {
    title: 'JobSpirit: Apply from hiring post', contexts: ['selection', 'link'], documentUrlPatterns: ['https://*.linkedin.com/*'],
  });
}

export function ensureOutreachContactMenu(): void {
  ensureMenu(OUTREACH_CONTACT_MENU, {
    title: 'JobSpirit: Review selected contact', contexts: ['selection'], documentUrlPatterns: ['https://*.linkedin.com/*', 'https://*.rocketreach.co/*'],
  });
}
