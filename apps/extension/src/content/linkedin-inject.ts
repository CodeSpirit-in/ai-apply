/**
 * Injected on demand by the popup via chrome.scripting.executeScript (always fresh code, no stale
 * content-script listener, no message-channel races). Exposes one global used by the next call.
 */
import { readOpenChat } from './linkedin-chat';
import { composeLinkedInMessage, peekComposeTarget, sendLinkedInMessage } from './linkedin-compose';
import { extractOutreachContext } from './outreach-extract';
import { readHiringPostSelection } from './hiring-post-selection';
import { advanceRocketReachFlow, clickRocketReachRevealButton, scanCareerContactsPage } from './career-contact-extract';

import { composeGmailDraft } from './gmail-compose';

declare global {
  interface Window {
    __apGmail?: { compose: (input: { to?: string; subject: string; body: string }) => ReturnType<typeof composeGmailDraft> };
    __apLinkedIn?: {
      version: number;
      readChat: (readMessages: boolean) => ReturnType<typeof readOpenChat>;
      compose: (text: string, onlyIf?: string) => ReturnType<typeof composeLinkedInMessage>;
      send: () => ReturnType<typeof sendLinkedInMessage>;
      selection: () => string;
      hiringPost: () => ReturnType<typeof readHiringPostSelection>;
      page: () => ReturnType<typeof extractOutreachContext>;
      scanContacts: (
        mode: 'company' | 'company-about' | 'linkedin-people' | 'rocketreach' | 'google-rocketreach' | 'google-linkedin' | 'rocketreach-profile',
        company: string,
        personName?: string,
        companyDomain?: string,
        excludeEmails?: string[],
      ) => ReturnType<typeof scanCareerContactsPage>;
      clickRocketReachReveal: () => boolean;
      advanceRocketReach: (personName?: string, preferRowFallback?: boolean) => ReturnType<typeof advanceRocketReachFlow>;
    };
  }
}

window.__apGmail = {
  compose: (input) => composeGmailDraft(document, input),
};

window.__apLinkedIn = {
  version: Date.now(),
  readChat: (readMessages) => ({ ...readOpenChat(document, readMessages === true), compose: peekComposeTarget(document) }),
  compose: (text, onlyIf) => composeLinkedInMessage(document, text, onlyIf),
  send: () => sendLinkedInMessage(document),
  selection: () => (window.getSelection()?.toString() || '').trim().slice(0, 6000),
  hiringPost: () => readHiringPostSelection(document),
  page: () => extractOutreachContext(document, window.location),
  scanContacts: (mode, company, personName, companyDomain, excludeEmails) =>
    scanCareerContactsPage(document, mode, company, personName, companyDomain, excludeEmails),
  clickRocketReachReveal: () => clickRocketReachRevealButton(document),
  advanceRocketReach: (personName, preferRowFallback) => advanceRocketReachFlow(document, personName, preferRowFallback),
};
