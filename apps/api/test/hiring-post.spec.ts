import { JSDOM } from 'jsdom';
import { readHiringPostSelection } from '../../extension/src/content/hiring-post-selection';
import { ensureHiringPostMenu, HIRING_POST_MENU } from '../../extension/src/background/hiring-post-menu';
import { canUseApplicationPreview, createHiringPost, hiringPostContacts, linkedInPostSource, publishedEmails, publicApplicationUrl } from '../../extension/src/lib/hiring-post';

describe('apply from a hiring post', () => {
  it('creates the missing selection menu on startup and updates it on later worker starts', () => {
    const globalState = globalThis as unknown as Record<string, unknown>;
    const originalChrome = globalState.chrome;
    const runtime = { lastError: undefined as { message: string } | undefined };
    let registered = false;
    const create = jest.fn((_options: unknown, done: () => void) => {
      registered = true;
      runtime.lastError = undefined;
      done();
    });
    const update = jest.fn((_id: string, _options: unknown, done: () => void) => {
      runtime.lastError = registered ? undefined : { message: 'Menu item is missing' };
      done();
    });
    globalState.chrome = { runtime, contextMenus: { create, update } };
    try {
      ensureHiringPostMenu();
      ensureHiringPostMenu();
      expect(create).toHaveBeenCalledTimes(1);
      expect(create).toHaveBeenCalledWith(expect.objectContaining({
        id: HIRING_POST_MENU, contexts: ['selection', 'link'], documentUrlPatterns: ['https://*.linkedin.com/*'],
      }), expect.any(Function));
      expect(update).toHaveBeenCalledTimes(2);
    } finally {
      if (originalChrome === undefined) delete globalState.chrome;
      else globalState.chrome = originalChrome;
    }
  });

  it('finds an email, an application link, or both', () => {
    expect(hiringPostContacts('Email Careers@Example.org.', [])).toEqual({ emails: ['careers@example.org'], links: [] });
    expect(hiringPostContacts('Apply at (https://forms.gle/example).', [])).toEqual({
      emails: [], links: [{ url: 'https://forms.gle/example', label: '' }],
    });
    expect(hiringPostContacts('Apply at https://jobs.example.org/apply', [
      { url: 'mailto:hiring%40example.org?subject=Role&cc=other@example.org', label: 'Email recruiter' },
      { url: 'https://jobs.example.org/apply', label: 'Apply here' },
    ])).toEqual({ emails: ['hiring@example.org'], links: [{ url: 'https://jobs.example.org/apply', label: 'Apply here' }] });
  });

  it('deduplicates recipients and leaves URL query values and mailto headers out', () => {
    expect(publishedEmails('Jobs@Example.org and jobs@example.org. https://jobs.example.org/apply?user=private@example.org', [
      'mailto:manager@example.org?bcc=another@example.org', 'mailto:ignored%0D%0A@example.org',
    ])).toEqual(['jobs@example.org', 'manager@example.org']);
  });

  it.each([
    'javascript:alert(1)', 'file:///resume.pdf', 'http://jobs.example.org/apply',
    'https://127.0.0.1/apply', 'https://admin.internal/apply',
    'https://trusted.example.org@different.example.org/apply', 'https://www.linkedin.com/in/recruiter',
  ])('ignores non-application or unsafe link %s', (url) => {
    expect(publicApplicationUrl(url)).toBeNull();
  });

  it('extracts labeled links from the selected post and excludes neighboring posts', () => {
    const dom = new JSDOM(`
      <article><div class="update-components-text">Apply at <a href="https://jobs.example.org/apply">this form</a>
        or email <a href="mailto:jobs@example.org">our hiring team</a>.</div>
        <aside><a href="mailto:commenter@example.org">Comment</a></aside></article>
      <article><div class="update-components-text">Other role <a href="https://other.example.org/apply">apply</a></div></article>
    `, { url: 'https://www.linkedin.com/feed/' });
    const node = dom.window.document.querySelector('article a')!.firstChild!;
    const range = dom.window.document.createRange();
    range.selectNodeContents(node);
    dom.window.getSelection()!.addRange(range);
    const selection = readHiringPostSelection(dom.window.document)!;
    const source = linkedInPostSource(dom.window.location.href)!;
    const post = createHiringPost('selected-post', source, selection, 'candidate');
    expect(post).toMatchObject({
      userId: 'candidate', sourceUrl: 'https://www.linkedin.com/feed/',
      emails: ['jobs@example.org'], links: [{ url: 'https://jobs.example.org/apply', label: 'this form' }],
    });
    dom.window.close();
  });

  it('requires the exact approved tab and settled destination before using the profile', () => {
    const preview = { tabId: 12, url: 'https://jobs.example.org/apply?id=4' };
    expect(canUseApplicationPreview(preview, { id: 12, url: preview.url })).toBe(true);
    expect(canUseApplicationPreview(preview, { id: 12, url: preview.url, pendingUrl: 'https://other.example.org' })).toBe(false);
    expect(canUseApplicationPreview(preview, { id: 12, url: 'https://jobs.example.org/apply?id=7' })).toBe(false);
    expect(canUseApplicationPreview(preview, { id: 13, url: preview.url })).toBe(false);
  });
});
