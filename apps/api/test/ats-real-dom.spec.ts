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
  it('fills the active form and advances via an externally associated Continue button', async () => {
    const dom = new JSDOM(`
      <header><form role="search"><input name="search"></form></header>
      <main>
        <form id="application">
          <label for="answer">Email address</label>
          <input id="answer" name="answer" type="email" required>
          <section hidden><input name="hidden-answer" required></section>
        </form>
        <footer><input id="next" type="submit" form="application" value="Save &amp; Continue"></footer>
      </main>`, { url: 'https://careers.example.org/jobs/apply' });
    const doc = dom.window.document;
    const adapter = getAdapterByPlatform('GENERIC')!;
    const form = doc.querySelector('form#application')!;
    const next = doc.querySelector('input#next')!;
    const click = jest.fn((event: Event) => {
      event.preventDefault();
      form.innerHTML = '<label for="answer">Why do you want this job?</label><textarea id="answer" name="answer" required></textarea><button id="final">Submit application</button>';
      next.remove();
    });
    next.addEventListener('click', click);
    expect((await adapter.detectForm(doc)).fields.map((field) => field.id)).toEqual(['answer']);
    const start = adapter.getFormStatus!(doc);
    expect(start.ready).toBe(true);
    expect(adapter.triggerNextStep!(doc)).toMatchObject({ triggered: false, error: expect.stringContaining('Email address') });
    expect(click).not.toHaveBeenCalled();
    doc.querySelector<HTMLInputElement>('#answer')!.value = 'candidate@example.org';
    expect(adapter.triggerNextStep!(doc)).toEqual({ triggered: true });
    expect(click).toHaveBeenCalledTimes(1);
    expect(adapter.getFormStatus!(doc)).toMatchObject({ ready: true, atFinalReview: true });
    expect(adapter.getFormStatus!(doc).stepSignature).not.toBe(start.stepSignature);
    expect((await adapter.detectForm(doc)).fields[0].label).toBe('Why do you want this job?');
    const submit = jest.fn();
    doc.querySelector('#final')!.addEventListener('click', submit);
    expect(adapter.triggerNextStep!(doc)).toEqual({ triggered: false, atFinalReview: true });
    expect(submit).not.toHaveBeenCalled();
    dom.window.close();
  });

  it('advances Google Forms sections with ARIA controls and detects the last section', () => {
    const dom = new JSDOM(`<form><div role="listitem"><div role="heading">Work location</div><div role="radio">Remote</div></div>
      <div role="button" aria-label="Next">→</div></form>`, { url: 'https://docs.google.com/forms/d/e/sample/viewform' });
    const doc = dom.window.document;
    const adapter = getAdapterByPlatform('GOOGLE_FORMS')!;
    doc.querySelector('[role="button"]')!.addEventListener('click', () => {
      doc.querySelector('form')!.innerHTML = '<div role="listitem"><div role="heading">Work authorization</div><div role="radio">Yes</div></div><div role="button">Submit</div>';
    });
    const before = adapter.getFormStatus!(doc);
    expect(before.ready).toBe(true);
    expect(adapter.triggerNextStep!(doc)).toEqual({ triggered: true });
    const after = adapter.getFormStatus!(doc);
    expect(after.atFinalReview).toBe(true);
    expect(after.stepSignature).not.toBe(before.stepSignature);
    dom.window.close();
  });

  it('reads questions from an open shadow root and clicks its labelled Next button', async () => {
    const dom = new JSDOM('<main><job-application></job-application></main>', { url: 'https://careers.example.org/apply' });
    const doc = dom.window.document;
    const root = doc.querySelector('job-application')!.attachShadow({ mode: 'open' });
    root.innerHTML = '<form><label id="email-title">Email address</label><input id="email" aria-labelledby="email-title"><span id="next-label">Next section</span><button type="button" aria-labelledby="next-label">→</button></form>';
    const adapter = getAdapterByPlatform('GENERIC')!;
    expect((await adapter.detectForm(doc)).fields[0].label).toBe('Email address');
    const click = jest.fn();
    root.querySelector('button')!.addEventListener('click', click);
    expect(adapter.triggerNextStep!(doc)).toEqual({ triggered: true });
    expect(click).toHaveBeenCalledTimes(1);
    dom.window.close();
  });

  it('finds an application inside a same-origin iframe instead of the surrounding page controls', async () => {
    const dom = new JSDOM('<main><iframe title="Job application"></iframe></main>', { url: 'https://careers.example.org/apply' });
    const doc = dom.window.document;
    const frame = doc.querySelector('iframe')!.contentDocument!;
    frame.body.innerHTML = '<form><label for="name">Full name</label><input id="name"><button type="button">Continue</button></form>';
    const adapter = getAdapterByPlatform('GENERIC')!;
    expect((await adapter.detectForm(doc)).fields.map((field) => field.label)).toEqual(['Full name']);
    const click = jest.fn();
    frame.querySelector('button')!.addEventListener('click', click);
    expect(adapter.triggerNextStep!(doc)).toEqual({ triggered: true });
    expect(click).toHaveBeenCalledTimes(1);
    dom.window.close();
  });

  it('fills an accessible custom radio group that gates Continue', async () => {
    const dom = new JSDOM(`<main><form><p id="work-mode">Preferred work mode</p>
      <div id="mode" role="radiogroup" aria-required="true" aria-labelledby="work-mode">
        <div role="radio" aria-checked="false">Remote</div>
        <div role="radio" aria-checked="false">On-site</div>
      </div><button type="button">Continue</button></form></main>`, { url: 'https://careers.example.org/apply' });
    const doc = dom.window.document;
    const adapter = getAdapterByPlatform('GENERIC')!;
    const choices = Array.from(doc.querySelectorAll('[role="radio"]'));
    for (const choice of choices) choice.addEventListener('click', () => {
      for (const option of choices) option.setAttribute('aria-checked', String(option === choice));
    });
    expect(adapter.triggerNextStep!(doc)).toMatchObject({ triggered: false, error: expect.stringContaining('Preferred work mode') });
    const result = await adapter.fillApplication({ id: 'one', fullName: 'Test Candidate', skills: [] } as never, null, { mode: 'Remote' }, doc);
    expect(result.details).toContainEqual(expect.objectContaining({ fieldId: 'mode', status: 'FILLED', value: 'Remote' }));
    expect(choices[0].getAttribute('aria-checked')).toBe('true');
    expect(adapter.triggerNextStep!(doc)).toEqual({ triggered: true });
    dom.window.close();
  });

  it('uses the final Greenhouse action only after approval and records a confirmed receipt', async () => {
    const dom = new JSDOM(
      '<main><form role="search"><button type="submit">Search</button></form><form id="application"><label>Name <input required value="Arjun"></label><button type="submit">Submit application</button></form></main>',
      { url: 'https://job-boards.greenhouse.io/company/jobs/7' },
    );
    const doc = dom.window.document;
    const adapter = getAdapterByPlatform('GREENHOUSE')!;
    const search = jest.fn();
    doc.querySelector('[role="search"] button')!.addEventListener('click', search);
    const submit = jest.fn((event: Event) => {
      event.preventDefault();
      doc.querySelector('main')!.innerHTML = '<h1>Thank you for applying</h1>';
    });
    doc.querySelector('#application button')!.addEventListener('click', submit);
    expect((await adapter.submitApplication('RESTRICTED_AUTOMATION', false, doc)).submitted).toBe(false);
    expect(submit).not.toHaveBeenCalled();
    expect((await adapter.submitApplication('RESTRICTED_AUTOMATION', true, doc)).submitted).toBe(true);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(search).not.toHaveBeenCalled();
    dom.window.close();
  });

  it('only submits an identifiable generic application, never an unrelated form', async () => {
    const dom = new JSDOM(`
      <form id="other"><label>Request <input required value="Example"></label><button>Submit</button></form>`,
      { url: 'https://careers.example.org/contact' });
    const doc = dom.window.document;
    const adapter = getAdapterByPlatform('GENERIC')!;
    const unrelated = jest.fn((event: Event) => event.preventDefault());
    doc.querySelector('button')!.addEventListener('click', unrelated);
    expect((await adapter.submitApplication('RESTRICTED_AUTOMATION', true, doc)).submitted).toBe(false);
    expect(unrelated).not.toHaveBeenCalled();

    doc.body.innerHTML = '<main><form id="application"><label>Email <input required type="email" value="a@example.org"></label><button>Submit application</button></form></main>';
    const confirmed = jest.fn((event: Event) => {
      event.preventDefault();
      doc.body.innerHTML = '<h1>Application successfully submitted</h1>';
    });
    doc.querySelector('button')!.addEventListener('click', confirmed);
    const results = await Promise.all([
      adapter.submitApplication('RESTRICTED_AUTOMATION', true, doc),
      adapter.submitApplication('RESTRICTED_AUTOMATION', true, doc),
    ]);
    expect(results.filter((item) => item.submitted)).toHaveLength(1);
    expect(confirmed).toHaveBeenCalledTimes(1);
    dom.window.close();
  });

  it('submits from the Workday review control and waits for the site receipt', async () => {
    const dom = new JSDOM(`<main data-automation-id="applyFlowPage">
      <h2 aria-current="step">Review</h2>
      <button type="button" data-automation-id="bottom-navigation-next-button">Submit</button>
    </main>`, { url: 'https://acme.myworkdayjobs.com/careers/job/example/apply' });
    const doc = dom.window.document;
    const adapter = getAdapterByPlatform('WORKDAY')!;
    const received = jest.fn(() => {
      doc.body.innerHTML = '<h1 data-automation-id="applicationConfirmation">Thank you for applying</h1>';
    });
    doc.querySelector('button')!.addEventListener('click', received);
    expect((await adapter.submitApplication('RESTRICTED_AUTOMATION', true, doc)).submitted).toBe(true);
    expect(received).toHaveBeenCalledTimes(1);
    dom.window.close();
  });

  it('uses only the LinkedIn Easy Apply modal final button', async () => {
    const dom = new JSDOM(`<main>
      <button type="button" id="outside">Submit application</button>
      <div role="dialog" class="jobs-easy-apply-modal"><h2>Review your application</h2>
        <button type="button" id="final" aria-label="Submit application">Submit application</button></div>
    </main>`, { url: 'https://www.linkedin.com/jobs/view/123' });
    const doc = dom.window.document;
    const adapter = getAdapterByPlatform('LINKEDIN')!;
    const outside = jest.fn();
    doc.querySelector('#outside')!.addEventListener('click', outside);
    const submit = jest.fn(() => { doc.body.innerHTML = '<h2>Application sent</h2>'; });
    doc.querySelector('#final')!.addEventListener('click', submit);
    expect((await adapter.submitApplication('RESTRICTED_AUTOMATION', true, doc)).submitted).toBe(true);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(outside).not.toHaveBeenCalled();
    dom.window.close();
  });

  it('fills ordinary application fields and leaves the CAPTCHA controls for the applicant', async () => {
    const dom = new JSDOM(`<main><form>
      <label>Full name <input id="name" required></label>
      <label>Why are you interested in this role? <textarea id="interest"></textarea></label>
      <fieldset id="verification">
        <label>Enter the characters shown <input id="code" required></label>
        <label>I am not a robot <input id="human" type="checkbox" required></label>
      </fieldset>
      <button id="next" type="button">Continue</button>
      <button id="submit">Submit application</button>
    </form></main>`,
      { url: 'https://careers.example.org/apply' });
    const doc = dom.window.document;
    const adapter = getAdapterByPlatform('GENERIC')!;
    const next = jest.fn();
    doc.querySelector('#next')!.addEventListener('click', next);
    const verificationEdited = jest.fn();
    doc.querySelector('#verification')!.addEventListener('input', verificationEdited);
    doc.querySelector('#verification')!.addEventListener('click', verificationEdited);
    const sent = jest.fn((event: Event) => {
      event.preventDefault();
      doc.body.innerHTML = '<h1>Thank you for applying</h1>';
    });
    doc.querySelector('#submit')!.addEventListener('click', sent);
    expect(adapter.hasVisibleVerification!(doc)).toBe(true);
    const schema = await adapter.detectForm(doc);
    expect(schema.fields.map((field) => field.id)).toEqual(['name', 'interest']);
    expect(schema.screenText).toBeUndefined();
    const fill = await withJsdomGlobals(dom, () => adapter.fillApplication(
      { id: 'candidate', fullName: 'Test Candidate', skills: [] } as never,
      null,
      { interest: 'I would like to work with this team.', code: 'EXAMPLE', human: 'yes' },
      doc,
    ));
    expect(fill).toMatchObject({ filledCount: 2, totalFields: 2, missingFields: [] });
    expect(doc.querySelector<HTMLInputElement>('#name')!.value).toBe('Test Candidate');
    expect(doc.querySelector<HTMLTextAreaElement>('#interest')!.value).toBe('I would like to work with this team.');
    expect(doc.querySelector<HTMLInputElement>('#code')!.value).toBe('');
    expect(doc.querySelector<HTMLInputElement>('#human')!.checked).toBe(false);
    expect(verificationEdited).not.toHaveBeenCalled();
    expect(adapter.triggerNextStep!(doc)).toMatchObject({ triggered: false, error: expect.stringContaining('verification') });
    expect(next).not.toHaveBeenCalled();
    expect((await adapter.submitApplication('RESTRICTED_AUTOMATION', true, doc)).status).toBe('BLOCKED');
    expect(sent).not.toHaveBeenCalled();
    doc.querySelector('#next')!.remove();
    doc.querySelector('#verification')!.remove(); // The fixture models the employer clearing verification.
    expect(adapter.hasVisibleVerification!(doc)).toBe(false);
    expect((await adapter.submitApplication('RESTRICTED_AUTOMATION', true, doc)).submitted).toBe(true);
    expect(sent).toHaveBeenCalledTimes(1);
    dom.window.close();
  });

  it('pauses before clicking Continue when an employer requires a one-time code', () => {
    const dom = new JSDOM('<main><form><label>Verification code <input autocomplete="one-time-code"></label><button type="button">Continue</button></form></main>',
      { url: 'https://careers.example.org/apply' });
    const doc = dom.window.document;
    const adapter = getAdapterByPlatform('GENERIC')!;
    const click = jest.fn();
    doc.querySelector('button')!.addEventListener('click', click);
    expect(adapter.getFormStatus!(doc)).toMatchObject({ ready: false, stepSignature: 'auth-required' });
    expect(adapter.triggerNextStep!(doc)).toMatchObject({ triggered: false, error: expect.any(String) });
    expect(click).not.toHaveBeenCalled();
    dom.window.close();
  });

  it('prefers the visible modal and leaves disabled, hidden and unrelated actions alone', () => {
    const dom = new JSDOM(`<main><form id="newsletter"><input type="email"><button type="button">Continue</button></form>
      <div role="dialog" aria-hidden="true"><input name="hidden"><button type="button">Next</button></div>
      <div role="dialog" aria-modal="true"><label>Phone <input type="tel" name="phone"></label>
        <button type="button" aria-disabled="true">Continue</button></div></main>`,
      { url: 'https://apply.workable.com/company/j/123/' });
    const doc = dom.window.document;
    const adapter = getAdapterByPlatform('WORKABLE')!;
    const handlers = Array.from(doc.querySelectorAll('button')).map((button) => {
      const click = jest.fn();
      button.addEventListener('click', click);
      return click;
    });
    expect(adapter.getFormStatus!(doc).ready).toBe(true);
    expect(adapter.triggerNextStep!(doc)).toMatchObject({ triggered: false, error: expect.stringContaining('disabled') });
    for (const click of handlers) expect(click).not.toHaveBeenCalled();
    dom.window.close();
  });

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
