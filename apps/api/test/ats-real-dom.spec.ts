import { JSDOM } from 'jsdom';
import { detectATSAdapter, dismissUploadPopups, getAdapterByPlatform } from '@applypilot/ats-adapters';

function withJsdomGlobals<T>(dom: JSDOM, fn: () => Promise<T>): Promise<T> {
  const keys = ['Event', 'MouseEvent', 'HTMLInputElement', 'HTMLSelectElement', 'HTMLTextAreaElement', 'HTMLElement'] as const;
  const saved = new Map<string, unknown>();
  const g = globalThis as Record<string, unknown>;
  const w = dom.window as unknown as Record<string, unknown>;
  for (const k of keys) {
    saved.set(k, g[k]);
    g[k] = w[k];
  }
  return fn().finally(() => {
    for (const k of keys) {
      if (saved.get(k) === undefined) delete g[k];
      else g[k] = saved.get(k);
    }
  });
}

describe('Real DOM ATS adapter integration (jsdom)', () => {
  it('clicks OK on a resume upload dialog, ignores unsafe/multi-field dialogs, and skips duplicate clicks', () => {
    const dom = new JSDOM(`
      <!doctype html>
      <html>
        <body>
          <div role="dialog" id="upload-ok">
            <p>Resume uploaded successfully. Do you want to autofill the form from your resume?</p>
            <button id="btn-cancel" type="button">Cancel</button>
            <button id="btn-ok" type="button">OK</button>
          </div>
          <div role="dialog" id="unsafe-submit">
            <p>Confirm submission of your application?</p>
            <button id="btn-submit-confirm" type="button">Confirm</button>
          </div>
          <div role="dialog" id="captcha-modal">
            <p>Verify you are human CAPTCHA challenge</p>
            <button id="btn-captcha" type="button">Continue</button>
          </div>
          <div role="dialog" id="easy-apply">
            <p>Upload your resume to apply</p>
            <input type="text" name="firstName" />
            <input type="email" name="email" />
            <button id="btn-easy" type="button">Continue</button>
          </div>
        </body>
      </html>
    `);
    const doc = dom.window.document;
    const clicks: string[] = [];
    for (const id of ['btn-cancel', 'btn-ok', 'btn-submit-confirm', 'btn-captcha', 'btn-easy']) {
      doc.getElementById(id)!.addEventListener('click', () => clicks.push(id));
    }

    const clicked = dismissUploadPopups(doc);
    expect(clicked).toEqual(['OK']);
    expect(clicks).toEqual(['btn-ok']);
    expect(dismissUploadPopups(doc)).toEqual([]);
  });

  it('matches preferred location aliases in real HTMLSelectElement and batches unmatched selects into ONE call', async () => {
    const dom = new JSDOM(`
      <!doctype html>
      <html>
        <body>
          <form>
            <label for="firstName">First Name</label>
            <input id="firstName" name="firstName" type="text" required />

            <label for="preferredLocation">Preferred Location</label>
            <select id="preferredLocation" name="preferredLocation">
              <option value="">Select location</option>
              <option value="mum">Mumbai</option>
              <option value="blr">Bangalore (HQ)</option>
            </select>

            <label for="cloudPlatform">Primary Cloud Platform</label>
            <select id="cloudPlatform" name="cloudPlatform">
              <option value="">Select cloud</option>
              <option value="aws">AWS</option>
              <option value="gcp">Google Cloud Platform</option>
            </select>

            <label for="officeBranch">Preferred Office Branch</label>
            <select id="officeBranch" name="officeBranch">
              <option value="">Select branch</option>
              <option value="chn">Chennai Office</option>
              <option value="hyd">Hyderabad Office</option>
            </select>
          </form>
        </body>
      </html>
    `);

    const keka = getAdapterByPlatform('KEKA')!;
    const batchCalls: Array<Array<{ id: string; label: string; desiredValue: string; options: string[] }>> = [];
    const res = await withJsdomGlobals(dom, () =>
      keka.fillApplication(
        {
          id: 'p1',
          userId: 'u1',
          fullName: 'Shivam Tiwari',
          isDefault: true,
          skills: [],
          preferences: { preferredJobLocations: ['Delhi', 'Bengaluru'] },
        },
        {
          id: 'r1',
          userId: 'u1',
          fileName: 'Shivam.pdf',
          fileType: 'pdf',
          fileSize: 100,
          parseStatus: 'COMPLETED',
          isDefault: true,
          createdAt: '',
          updatedAt: '',
        },
        {},
        dom.window.document,
        undefined,
        undefined,
        async (items) => {
          batchCalls.push(items);
          return items.map((it) => (it.label.includes('Cloud') ? 'Google Cloud Platform' : 'Chennai Office'));
        },
      ),
    );

    expect((dom.window.document.getElementById('firstName') as HTMLInputElement).value).toBe('Shivam');
    expect(res.details.find((d) => d.fieldId === 'preferredLocation')?.value).toBe('Bangalore (HQ)');
    expect(batchCalls).toHaveLength(1);
    expect(batchCalls[0].map((i) => i.label)).toEqual(
      expect.arrayContaining(['Primary Cloud Platform', 'Preferred Office Branch']),
    );
    expect(res.details.find((d) => d.fieldId === 'cloudPlatform')?.value).toBe('Google Cloud Platform');
    expect(res.details.find((d) => d.fieldId === 'officeBranch')?.value).toBe('Chennai Office');
  });

  it('guards Google Forms submission on missing required fields and CAPTCHAs using real DOM', async () => {
    const dom = new JSDOM(`
      <!doctype html>
      <html>
        <body>
          <div role="listitem">
            <div role="heading">Full Name *</div>
            <input type="text" required aria-label="Full Name" />
          </div>
          <div role="button" aria-label="Submit">Submit</div>
        </body>
      </html>
    `);
    const gf = getAdapterByPlatform('GOOGLE_FORMS')!;
    const blocked = await gf.submitApplication('RESTRICTED_AUTOMATION', true, dom.window.document);
    expect(blocked.submitted).toBe(false);
    expect(blocked.status).toBe('BLOCKED');
    expect(blocked.message).toContain('Full Name');

    // Fill the required input and verify auto-submit clicks Submit and detects confirmation when DOM updates.
    (dom.window.document.querySelector('input') as HTMLInputElement).value = 'Shivam Tiwari';
    dom.window.document.querySelector('[role="button"]')!.addEventListener('click', () => {
      dom.window.document.body.innerHTML = '<p>Your response has been recorded.</p>';
    });
    const ok = await gf.submitApplication('RESTRICTED_AUTOMATION', true, dom.window.document);
    expect(ok.submitted).toBe(true);
    expect(ok.status).toBe('SUBMITTED');
  });

  it('clicks Apply / Register buttons on custom career pages while ignoring filters and navbar links', async () => {
    const dom = new JSDOM(`
      <!doctype html>
      <html>
        <body>
          <header>
            <button id="nav-apply">Apply</button>
            <button id="nav-login">Log In</button>
          </header>
          <main>
            <div class="filters">
              <button id="filter-apply">Apply Filter</button>
            </div>
            <h1>Frontend Developer</h1>
            <button id="btn-register">Register Now →</button>
          </main>
        </body>
      </html>
    `);
    const generic = getAdapterByPlatform('GENERIC')!;
    const clicks: string[] = [];
    for (const id of ['nav-apply', 'nav-login', 'filter-apply', 'btn-register']) {
      dom.window.document.getElementById(id)!.addEventListener('click', () => clicks.push(id));
    }

    const trig = await withJsdomGlobals(dom, async () => generic.triggerApply!(dom.window.document));
    expect(trig.triggered).toBe(true);
    expect(clicks).toEqual(['btn-register']);

    // Once modal opens ("Apply for Frontend Developer"), getFormStatus reports ready = true.
    const modalDom = new JSDOM(`
      <!doctype html>
      <html>
        <body>
          <div role="dialog">
            <h2>Apply for Frontend Developer</h2>
            <input type="text" placeholder="Your Full Name" />
            <input type="email" placeholder="Email Address" />
            <input type="tel" placeholder="Contact Number" />
            <input type="file" />
          </div>
        </body>
      </html>
    `);
    expect(generic.getFormStatus!(modalDom.window.document).ready).toBe(true);
    const detected = await detectATSAdapter('https://agencynetwork.org/careers/7/frontend-developer', modalDom.window.document);
    expect(detected?.platform).toBe('GENERIC');
  });

  it('finds Easy Apply on LinkedIn split-pane listings and advances Next inside the modal', async () => {
    const dom = new JSDOM(`
      <!doctype html>
      <html>
        <body>
          <div class="search-reusables__filter-bar">
            <button id="filter-ea" aria-label="Easy Apply filter">Easy Apply</button>
          </div>
          <main class="scaffold-layout__main">
            <div class="scaffold-layout__list">
              <ul>
                <li><button id="list-ea">Easy Apply</button></li>
              </ul>
            </div>
            <div class="scaffold-layout__detail">
              <div class="jobs-details__main-content">
                <button id="detail-ea" class="jobs-apply-button" aria-label="Easy Apply to Software Engineer at Acme">
                  <span>Easy Apply</span>
                </button>
              </div>
            </div>
          </main>
        </body>
      </html>
    `);
    const li = getAdapterByPlatform('LINKEDIN')!;
    const clicks: string[] = [];
    for (const id of ['filter-ea', 'list-ea', 'detail-ea']) {
      dom.window.document.getElementById(id)!.addEventListener('click', () => clicks.push(id));
    }

    const trig = await withJsdomGlobals(dom, async () => li.triggerApply!(dom.window.document));
    expect(trig.triggered).toBe(true);
    expect(clicks).toEqual(['detail-ea']);

    // Now simulate the Easy Apply modal opening with a data-easy-apply-next-button Next button.
    const modalDom = new JSDOM(`
      <!doctype html>
      <html>
        <body>
          <div role="dialog" class="artdeco-modal jobs-easy-apply-modal">
            <h2>Apply to Acme</h2>
            <input id="phone" type="tel" />
            <button id="next-btn" data-easy-apply-next-button aria-label="Continue to next step">Next</button>
          </div>
        </body>
      </html>
    `);
    let nextClicks = 0;
    modalDom.window.document.getElementById('next-btn')!.addEventListener('click', () => {
      nextClicks += 1;
    });
    const nextTrig = await withJsdomGlobals(modalDom, async () => li.triggerNextStep!(modalDom.window.document));
    expect(nextTrig.triggered).toBe(true);
    expect(nextClicks).toBe(1);
  });
});
