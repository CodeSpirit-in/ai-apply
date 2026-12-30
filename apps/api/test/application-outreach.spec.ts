import { ApplicationOutreachController, evaluateContactDeterministic, linkedInEntity, postingFromHtml, rocketReachWorkEmail, shortlistApplicationContacts } from '../src/outreach/application-outreach';
import { buildCandidateDomains, discoverCompanyDomain, enrichCareerEmails, generatePersonCandidates } from '../src/outreach/email-enrichment';
import { buildTemplateOutreach } from '../src/ai/quality/outreach-template';
import { GmailService, signOAuthState, verifyOAuthStateData } from '../src/outreach/outreach.module';
import * as security from '../src/common/security';
import type { JobSourcesService } from '../src/job-sources/job-sources.module';

const jobUrl = 'https://jobs.ashbyhq.com/bright-labs/12345678-aaaa-bbbb-cccc-123456789abc';
const company = 'Bright Labs';

const posting = (name: string, title: string, url: string) => ({
  '@context': 'https://schema.org', '@type': 'JobPosting', title, url,
  description: '<p>Build React interfaces that meet accessibility requirements.</p>',
  hiringOrganization: { name, sameAs: 'https://in.linkedin.com/company/bright-labs?tracking=ignored' },
});

describe('application outreach', () => {
  afterEach(() => jest.restoreAllMocks());

  it('takes the employer, role and canonical LinkedIn company from the matching public posting', () => {
    const html = `<script type="application/ld+json">${JSON.stringify({ '@graph': [posting('Other employer', 'Sales', 'https://jobs.example.org/sales'), posting(company, 'Frontend Engineer', jobUrl)] })}</script>`;
    expect(postingFromHtml(html, new URL(jobUrl))).toMatchObject({
      company, role: 'Frontend Engineer', companyLinkedin: 'https://www.linkedin.com/company/bright-labs', description: expect.stringContaining('accessibility'),
    });
  });

  it('leaves the employer open when the page does not identify a company', () => {
    expect(postingFromHtml('<title>Sign in</title>', new URL('https://forms.example.org/abc'))).toMatchObject({ company: '', role: '' });
    expect(linkedInEntity('https://linkedin.com.example.org/company/fake', 'company')).toBeUndefined();
    expect(linkedInEntity('https://www.linkedin.com/in/an-employee', 'company')).toBeUndefined();
  });

  it('reads a company’s public page metadata when JobPosting markup is absent', () => {
    expect(postingFromHtml('<meta content="Bright Labs" property="og:site_name"><title>Frontend Engineer</title>', new URL('https://bright.example.org/jobs/apply')))
      .toMatchObject({ company, role: 'Frontend Engineer' });
  });

  it('lists distinct roles from a public career page for applicant review', async () => {
    const listings = [posting(company, 'Frontend Engineer', jobUrl), posting(company, 'Product Designer', 'https://bright.example.org/careers/design')];
    jest.spyOn(security, 'safeFetch').mockResolvedValue(new Response(
      `<script type="application/ld+json">${JSON.stringify({ '@graph': [...listings, listings[0]] })}</script>`,
    ));
    await expect(new ApplicationOutreachController().scan({ url: 'https://bright.example.org/careers' })).resolves.toMatchObject({
      source: 'listings', roles: [
        { url: jobUrl, company, role: 'Frontend Engineer' },
        { url: 'https://bright.example.org/careers/design', company, role: 'Product Designer' },
      ],
    });
  });

  it('uses the configured public board adapter for a supported career-board root', async () => {
    jest.spyOn(security, 'safeFetch').mockResolvedValue(new Response('<title>Careers</title>'));
    const fetchPublicBoard = jest.fn(async () => [
      { title: 'Frontend Engineer', companyName: company, applicationUrl: jobUrl, description: 'Build accessible forms.' },
    ]);
    const sources = { fetchPublicBoard, extractHtmlJobLinks: () => [] } as unknown as JobSourcesService;
    await expect(new ApplicationOutreachController(sources).scan({ url: 'https://jobs.ashbyhq.com/bright-labs' })).resolves.toMatchObject({
      source: 'board', posting: { company, role: '' }, roles: [{ company, role: 'Frontend Engineer' }],
    });
    expect(fetchPublicBoard).toHaveBeenCalledWith('ASHBY', 'bright-labs', undefined);
  });

  it('reads a Workable job application URL through the public Workable APIs', async () => {
    const fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async (input) => {
      const target = String(input);
      if (target.includes('/api/v1/widget/accounts/lokal-app')) {
        return new Response(JSON.stringify({
          name: 'Lokal App',
          jobs: [{ shortcode: 'CD0EE1FF64', title: 'Product Analyst - II', url: 'https://apply.workable.com/j/CD0EE1FF64' }],
        }));
      }
      if (target.includes('/api/v2/accounts/lokal-app/jobs/CD0EE1FF64')) {
        return new Response(JSON.stringify({
          title: 'Product Analyst - II',
          description: '<p>Drive product analytics &amp; growth metrics.</p>',
          requirements: '<ul><li>2+ years SQL &amp; Python</li></ul>',
        }));
      }
      throw new Error(`Unexpected URL: ${target}`);
    });
    await expect(new ApplicationOutreachController().scan({ url: 'https://apply.workable.com/lokal-app/j/CD0EE1FF64/apply' }))
      .resolves.toMatchObject({
        source: 'posting',
        posting: {
          company: 'Lokal App',
          role: 'Product Analyst - II',
          description: expect.stringContaining('Drive product analytics & growth metrics.'),
        },
        roles: [{ company: 'Lokal App', role: 'Product Analyst - II' }],
      });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('uses the public Workable board adapter for a Workable career root URL', async () => {
    jest.spyOn(security, 'safeFetch').mockResolvedValue(new Response('<title>Careers</title>'));
    const fetchPublicBoard = jest.fn(async () => [
      { title: 'Product Analyst - II', companyName: 'Lokal App', applicationUrl: 'https://apply.workable.com/lokal-app/j/CD0EE1FF64/' },
    ]);
    const sources = { fetchPublicBoard, extractHtmlJobLinks: () => [] } as unknown as JobSourcesService;
    await expect(new ApplicationOutreachController(sources).scan({ url: 'https://apply.workable.com/lokal-app/' }))
      .resolves.toMatchObject({
        source: 'board',
        posting: { company: 'Lokal App', role: '' },
        roles: [{ company: 'Lokal App', role: 'Product Analyst - II' }],
      });
    expect(fetchPublicBoard).toHaveBeenCalledWith('WORKABLE', 'lokal-app', undefined);
  });

  it.each([
    ['uses the employer named in the career-page title', 'Careers at Bright Labs | Open roles', company],
    ['does not guess the employer from a generic career subdomain', 'Careers', ''],
  ])('%s', async (_case, title, expectedCompany) => {
    jest.spyOn(security, 'safeFetch').mockResolvedValue(new Response(`<title>${title}</title>`));
    const sources = { extractHtmlJobLinks: () => [
      { title: 'Frontend Engineer', companyName: 'careers', applicationUrl: 'https://careers.example.org/jobs/frontend', metadata: { scrapedVia: 'html-links' } },
    ] } as unknown as JobSourcesService;
    await expect(new ApplicationOutreachController(sources).scan({ url: 'https://careers.example.org/jobs' })).resolves.toMatchObject({
      source: 'listings', posting: { company: expectedCompany }, roles: [{ company: expectedCompany, role: 'Frontend Engineer' }],
    });
  });

  it('prioritizes HR + CTO/CEO/Hiring Manager (with work email) and two role-relevant referral peers', () => {
    const result = shortlistApplicationContacts(company, 'Frontend Engineer', [
      { id: 1, name: 'Anu Rao', current_title: 'Recruiter', current_employer: 'Bright Labs' },
      { id: 2, name: 'Pia Das', current_title: 'Head of People', current_employer: 'Bright Labs Pvt Ltd', current_work_email: 'pia@bright.example.org', current_employer_linkedin_url: 'https://linkedin.com/company/bright-labs' },
      { id: 8, name: 'Riya Kapoor', current_title: 'CTO', current_employer: company, current_work_email: 'riya@bright.example.org', linkedin_url: 'https://linkedin.com/in/riya-kapoor' },
      { id: 3, name: 'Sam Shah', current_title: 'Senior Frontend Engineer', current_employer: company, linkedin_url: 'https://linkedin.com/in/sam-shah' },
      { id: 4, name: 'Dana Verma', current_title: 'Frontend Developer', current_employer: company },
      { id: 9, name: 'Extra Peer', current_title: 'Frontend Engineer', current_employer: company },
      { id: 5, name: 'Unrelated Person', current_title: 'Sales Representative', current_employer: company },
      { id: 6, name: 'Different Employer', current_title: 'Lead Frontend Engineer', current_employer: 'Bright Labs Staffing' },
      { id: 7, name: 'Duplicate Profile', current_title: 'Frontend Engineer', current_employer: company, linkedin_url: 'https://linkedin.com/in/sam-shah?ref=other' },
    ]);
    expect(result.contacts.map(({ id, track }) => [id, track])).toEqual([
      ['8', 'HIRING'],
      ['2', 'HIRING'],
      ['1', 'HIRING'],
      ['3', 'REFERRAL'],
      ['4', 'REFERRAL'],
    ]);
    expect(result.alternateHiringContacts.map((person) => person.id)).toEqual([]);
    expect(result.alternateReferralContacts?.map((person) => person.id)).toEqual(['9']);
    expect(result.companyLinkedin).toBe('https://www.linkedin.com/company/bright-labs');
  });

  it('ignores a personal address and prefers a provider-verified professional address', () => {
    expect(rocketReachWorkEmail({ current_work_email: 'someone@gmail.com' })).toBeUndefined();
    expect(rocketReachWorkEmail({ current_work_email: 'someone@bright.example.org', suppressed: true })).toBeUndefined();
    expect(rocketReachWorkEmail({ emails: [
      { email: 'someone@yahoo.com', smtp_valid: 'valid', type: 'personal' },
      { email: 'someone@bright.example.org', smtp_valid: 'valid', type: 'professional' },
    ] })).toBe('someone@bright.example.org');
  });

  it('uses the official provider search API with the confirmed employer', async () => {
    const fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ profiles: [] })));
    await expect(new ApplicationOutreachController().contacts({ apiKey: 'mock-key', company, role: 'Frontend Engineer' })).resolves.toMatchObject({ contacts: [] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const [url, init] of fetchMock.mock.calls) {
      expect(String(url)).toBe('https://api.rocketreach.co/api/v2/search');
      expect(init).toMatchObject({ method: 'POST', redirect: 'error' });
      expect(JSON.parse(String(init?.body)).query.current_employer).toEqual([company]);
    }
  });

  it('checks an existing paid lookup without issuing a second lookup', async () => {
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify([
      { id: 2, status: 'complete', current_employer: company, current_work_email: 'pia@bright.example.org' },
    ])));
    await expect(new ApplicationOutreachController().lookup({ apiKey: 'mock-key', company, id: '2', checkStatus: true }))
      .resolves.toEqual({ pending: false, workEmail: 'pia@bright.example.org' });
    expect(String(fetchMock.mock.calls[0][0])).toContain('/person/checkStatus?ids=2');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('blocks delivery if the connected mailbox differs from the sender the user reviewed', async () => {
    const gmail = new GmailService({} as never);
    const access = gmail as unknown as { getAccessToken: (userId: string) => Promise<{ token: string; email: string }> };
    jest.spyOn(access, 'getAccessToken').mockResolvedValue({ token: 'fixture', email: 'different@example.org' });
    const fetchMock = jest.spyOn(global, 'fetch');
    await expect(gmail.send('user', {
      to: 'hr@bright.example.org', expectedFrom: 'reviewed@example.org', subject: 'Frontend Engineer application', text: 'A complete application email.',
    })).rejects.toThrow('connected Gmail account changed');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps the exact job and one referral ask in email and makes connection notes short', () => {
    const params = {
      intent: 'REFERRAL' as const, tone: 'concise' as const, roleTitle: 'Frontend Engineer', company, recruiterName: 'Anu Rao',
      applicationUrl: jobUrl, contextKind: 'JD' as const, context: 'Experience building accessible React forms.', attachResume: false,
      profile: { fullName: 'Pat Doe', skills: ['React'] } as never, recipientRole: 'Senior Frontend Engineer',
    };
    const email = buildTemplateOutreach({ ...params, channel: 'EMAIL' });
    expect(email.body).toContain('Frontend Engineer');
    expect(email.body).toContain(jobUrl);
    expect(email.body).toContain('your perspective as a Senior Frontend Engineer');
    expect(email.body).toContain('If referrals are open for this role');
    expect(email.body).not.toContain('attached');
    const note = buildTemplateOutreach({ ...params, channel: 'LINKEDIN', variant: 'note' });
    expect(note.body).toMatch(/connect/i);
    expect(note.body.length).toBeLessThanOrEqual(200);
    expect(note.body).not.toContain(jobUrl);
  });

  it('builds a grounded AI outreach click plan and rejects invented company URLs', async () => {
    const generateJson = jest.fn(async () => ({
      data: {
        selectedCompanyLinkedin: 'https://www.linkedin.com/company/invented-fake',
        hiringKeywords: ['Talent Acquisition', 'Founder', 'Analytics Manager'],
        referralKeywords: ['Product Analyst', 'Data Analyst'],
        summary: 'Open Lokal People tab and message HR + Founder, plus 2 Product Analysts.',
        decisions: [
          { name: 'Priya Nair', action: 'APPLY_COLD', channel: 'EMAIL_AND_LINKEDIN', reason: 'Leads hiring for product roles.' },
          { name: 'Rohan Mehta', action: 'REFERRAL', channel: 'CONNECTION_NOTE', reason: 'Works as a Product Analyst.' },
          { name: 'Sales Rep', action: 'SKIP', channel: 'NONE', reason: 'Unrelated sales function.' },
        ],
      },
      provider: 'gemini',
      model: 'gemini-2.5-flash',
    }));
    const aiService = {
      getProviderForUser: jest.fn(async () => ({ isConfigured: () => true, generateJson })),
    };
    const controller = new ApplicationOutreachController(undefined, aiService as never);
    const plan = await controller.plan(
      { userId: 'u1', email: 'u1@example.com', role: 'USER' },
      {
        company: 'Lokal App',
        role: 'Product Analyst - II',
        companyCandidates: [{ url: 'https://www.linkedin.com/company/getlokal', label: 'Lokal' }],
        scannedPeople: [
          { name: 'Priya Nair', title: 'Talent Acquisition Lead', workEmail: 'priya@lokalapp.com', linkedinUrl: 'https://www.linkedin.com/in/priya-nair' },
          { name: 'Rohan Mehta', title: 'Product Analyst', linkedinUrl: 'https://www.linkedin.com/in/rohan-mehta' },
          { name: 'Sales Rep', title: 'Account Executive' },
        ],
      },
    );

    expect(plan.usedAi).toBe(true);
    // AI-invented URL rejected — falls back to the real scanned candidate URL!
    expect(plan.companyLinkedin).toBe('https://www.linkedin.com/company/getlokal');
    expect(plan.whereToClick[0].url).toContain('/people/?keywords=');
    expect(plan.whereToClick[1].url).toContain('/people/?keywords=');
    expect(plan.whoToContact.map((w) => [w.name, w.action, w.channel])).toEqual([
      ['Priya Nair', 'APPLY_COLD', 'EMAIL_AND_LINKEDIN'],
      ['Rohan Mehta', 'REFERRAL', 'CONNECTION_NOTE'],
      ['Sales Rep', 'SKIP', 'NONE'],
    ]);
  });

  it('builds startup domain and person email candidates and enriches honestly for non-catch-all and catch-all domains', async () => {
    expect(buildCandidateDomains('Lokal App', 'https://apply.workable.com/lokal-app/j/CD0EE1FF64/apply'))
      .toEqual(expect.arrayContaining(['lokalapp.com', 'getlokalapp.com', 'lokal.com', 'lokal.in']));
    expect(generatePersonCandidates('Jani Pasha', 'getlokalapp.com').map((c) => c.email).slice(0, 3))
      .toEqual(['jani@getlokalapp.com', 'jani.pasha@getlokalapp.com', 'jpasha@getlokalapp.com']);

    // Non-catch-all: accepts first@, rejects first.last@ and flast@, excludes rejected role inbox jobs@
    const fakeEmailTools = {
      getSiteSnapshot: jest.fn(async () => ({
        origin: 'https://getlokalapp.com',
        emails: [['support@getlokalapp.com', 'https://getlokalapp.com/about']],
        people: [],
        founders: [
          { name: 'Jani Pasha', title: 'Founder', sourceUrl: 'https://getlokalapp.com/about' },
          { name: 'Vipul Chaudhary', title: 'Founder', sourceUrl: 'https://getlokalapp.com/about' },
        ],
        pages: 2,
      })),
      probeDomainBatch: jest.fn(async (_d: string, emails: string[]) => ({
        mail: { hasMail: true, hosts: ['smtp.google.com'] },
        auth: { spf: true, dmarc: true, dmarcPolicy: 'none' as const },
        probe: {
          outcomes: new Map(
            emails.map((e) => [
              e,
              ['jani@getlokalapp.com', 'vipul@getlokalapp.com', 'hr@getlokalapp.com', 'careers@getlokalapp.com', 'support@getlokalapp.com'].includes(e)
                ? 'accepted'
                : 'rejected',
            ]),
          ),
          diagnostics: new Map(),
          catchAll: false,
          available: true,
          policyAfterUserCheck: false,
          lastCode: 250,
          lastDiagnostic: '250 OK',
          blockedReason: null,
          mxHost: 'smtp.google.com',
          controlProbe: null,
        },
      })),
    };

    const res = await enrichCareerEmails(fakeEmailTools as never, {
      company: 'Lokal App',
      companyDomain: 'getlokalapp.com',
      contacts: [{ name: 'Riya Nair', title: 'Product Analyst', track: 'REFERRAL' }],
    });
    expect(res.pattern).toBe('first@getlokalapp.com');
    expect(res.acceptAll).toBe(false);
    expect(res.publicFounders.map((f) => [f.name, f.email, f.emailStatus])).toEqual([
      ['Jani Pasha', 'jani@getlokalapp.com', 'verified'],
      ['Vipul Chaudhary', 'vipul@getlokalapp.com', 'verified'],
    ]);
    expect(res.companyInboxes.map((i) => i.email)).toEqual(['hr@getlokalapp.com', 'careers@getlokalapp.com', 'support@getlokalapp.com']);
    expect(res.results[0]).toMatchObject({ name: 'Riya Nair', status: 'unavailable' });

    // Catch-all: never lies and claims SMTP verified; returns catch_all + alternates
    const origGravatar = process.env.EMAIL_CHECK_GRAVATAR;
    process.env.EMAIL_CHECK_GRAVATAR = 'false';
    const catchAllTools = {
      ...fakeEmailTools,
      probeDomainBatch: jest.fn(async (_d: string, emails: string[]) => ({
        mail: { hasMail: true, hosts: ['mx.example.com'] },
        auth: { spf: true, dmarc: false, dmarcPolicy: null },
        probe: {
          outcomes: new Map(emails.map((e) => [e, 'accepted' as const])),
          diagnostics: new Map(),
          catchAll: true,
          available: true,
          policyAfterUserCheck: false,
          lastCode: 250,
          lastDiagnostic: '250 OK',
          blockedReason: null,
          mxHost: 'mx.example.com',
          controlProbe: null,
        },
      })),
    };
    const catchRes = await enrichCareerEmails(catchAllTools as never, {
      company: 'Lokal App',
      companyDomain: 'getlokalapp.com',
      contacts: [{ name: 'Riya Nair', title: 'Product Analyst', track: 'REFERRAL' }],
    });
    expect(catchRes.results[0].status).toBe('catch_all');
    expect(catchRes.results[0].alternates.length).toBeGreaterThan(0);
    if (origGravatar === undefined) delete process.env.EMAIL_CHECK_GRAVATAR;
    else process.env.EMAIL_CHECK_GRAVATAR = origGravatar;
  });

  it('falls back to public board API even when board HTML fails, supports .app/*now.com, rejects .invalid, dedupes plan keywords, and allowlists OAuth returnTo', async () => {
    jest.spyOn(security, 'safeFetch').mockResolvedValue(new Response('Forbidden', { status: 403 }));
    const fetchPublicBoard = jest.fn(async () => [
      { title: 'Product Engineer', companyName: 'PostHog', applicationUrl: 'https://jobs.ashbyhq.com/posthog/123', description: 'Build product.' },
    ]);
    const sources = { fetchPublicBoard, extractHtmlJobLinks: () => [] } as unknown as JobSourcesService;
    await expect(new ApplicationOutreachController(sources).scan({ url: 'https://jobs.ashbyhq.com/posthog' }))
      .resolves.toMatchObject({ source: 'board', posting: { company: 'PostHog' }, roles: [{ role: 'Product Engineer' }] });

    expect(buildCandidateDomains('Linear')).toContain('linear.app');
    expect(buildCandidateDomains('Zepto')).toContain('zeptonow.com');
    const ev = await import('../src/email-tools/email-verify');
    const mxSpy = jest.spyOn(ev, 'resolveMailHosts').mockResolvedValue({ hasMail: false, hosts: [] });
    await expect(discoverCompanyDomain({ company: 'NoSuch', postingUrl: 'https://example.invalid/jobs' })).resolves.toEqual({});
    mxSpy.mockRestore();

    const plan = await new ApplicationOutreachController().plan(
      { userId: 'u1', email: 'u1@example.com', role: 'USER' },
      { company: 'Lokal App', role: 'Product Analyst - II', companyLinkedin: 'https://www.linkedin.com/company/lokal-app' },
    );
    expect(new Set(plan.referralKeywords.map((k) => k.toLowerCase())).size).toBe(plan.referralKeywords.length);
    expect(plan.whereToClick[2].url.toLowerCase()).not.toContain('product%20analyst%20product%20analyst');

    expect(verifyOAuthStateData(signOAuthState('u1', Date.now(), '/outreach/application'))?.returnTo).toBe('/outreach/application');
    expect(verifyOAuthStateData(signOAuthState('u1', Date.now(), 'https://evil.com'))?.returnTo).toBe('/outreach');

    const note = buildTemplateOutreach({
      intent: 'REFERRAL', tone: 'concise', roleTitle: 'Product Analyst - II', company: 'Lokal App',
      recruiterName: 'Rohan Mehta', recipientRole: 'Product Analyst', channel: 'LINKEDIN', variant: 'note',
      contextKind: 'JD', context: 'SQL and Python', profile: { fullName: 'Shivam', skills: [{ name: 'SQL' }] } as never,
    });
    expect(note.body).toMatch(/^Hi Rohan, saw your work/);
  });

  it('strips career subdomains, adds .club/.so TLDs, fills company fallback on employer pages, gives friendly LinkedIn error, and hides catch-all website-scraped investors', async () => {
    expect(buildCandidateDomains('CRED')).toEqual(expect.arrayContaining(['cred.club', 'cred.com']));
    expect(postingFromHtml('<html><title>Careers</title></html>', new URL('https://careers.swiggy.com/jobs/')))
      .toMatchObject({ company: 'Swiggy', companyDomain: 'swiggy.com', companyWebsite: 'https://swiggy.com' });
    await expect(new ApplicationOutreachController().scan({ url: 'https://www.linkedin.com/jobs/view/123456' }))
      .rejects.toThrow(/LinkedIn pages require login/);

    const fakeTools = {
      getSiteSnapshot: jest.fn(async () => ({
        origin: 'https://vercel.com',
        emails: [],
        people: [],
        founders: [{ name: 'Anthony Casalena', title: 'Founder', sourceUrl: 'https://vercel.com/about' }],
        pages: 2,
      })),
      probeDomainBatch: jest.fn(async (_d: string, emails: string[]) => ({
        mail: { hasMail: true, hosts: ['smtp.google.com'] },
        auth: { spf: true, dmarc: true, dmarcPolicy: 'reject' as const },
        probe: {
          outcomes: new Map(emails.map((e) => [e, 'accepted' as const])),
          diagnostics: new Map(),
          catchAll: true,
          available: true,
          policyAfterUserCheck: false,
          lastCode: 250,
          lastDiagnostic: '250 OK',
          blockedReason: null,
          mxHost: 'smtp.google.com',
          controlProbe: null,
        },
      })),
    };
    const origGravatar = process.env.EMAIL_CHECK_GRAVATAR;
    process.env.EMAIL_CHECK_GRAVATAR = 'false';
    const res = await enrichCareerEmails(fakeTools as never, {
      company: 'Vercel',
      companyDomain: 'vercel.com',
      contacts: [],
    });
    expect(res.publicFounders).toEqual([]);
    if (origGravatar === undefined) delete process.env.EMAIL_CHECK_GRAVATAR;
    else process.env.EMAIL_CHECK_GRAVATAR = origGravatar;
  });

  it('guarantees separate CEO/Founder, CTO, Hiring Manager, and HR slots even when multiple executives appear', () => {
    const result = shortlistApplicationContacts(company, 'Backend Engineer', [
      { id: 10, name: 'Asha CEO', current_title: 'Founder & CEO', current_employer: company, current_work_email: 'asha@bright.example.org' },
      { id: 11, name: 'Vikram CoFounder', current_title: 'Co-Founder', current_employer: company, current_work_email: 'vikram@bright.example.org' },
      { id: 12, name: 'Riya CTO', current_title: 'CTO', current_employer: company },
      { id: 13, name: 'Kabir HM', current_title: 'Engineering Manager', current_employer: company },
      { id: 14, name: 'Neha HR', current_title: 'Technical Recruiter', current_employer: company },
      { id: 15, name: 'Dev Peer', current_title: 'Senior Backend Engineer', current_employer: company },
    ]);
    expect(result.contacts.map(({ id, track }) => [id, track])).toEqual([
      ['10', 'HIRING'],
      ['12', 'HIRING'],
      ['13', 'HIRING'],
      ['14', 'HIRING'],
      ['15', 'REFERRAL'],
    ]);
  });

  it('evaluates RocketReach candidates accurately: rejects wrong/foreign companies and tags CEO/CTO/HM/HR', () => {
    expect(evaluateContactDeterministic({
      company: 'Lokal App',
      role: 'Product Analyst',
      companyDomain: 'getlokalapp.com',
      candidateName: 'Maxime Blanchet',
      candidateTitle: 'Co-founder',
      candidateCompany: 'TONIQ',
      candidateSnippet: 'm***@lokal-app.fr',
    })).toMatchObject({ isRightCompany: false, tag: 'WRONG' });

    expect(evaluateContactDeterministic({
      company: 'Lokal App',
      role: 'Product Analyst',
      companyDomain: 'getlokalapp.com',
      candidateName: 'Jani Pasha',
      candidateTitle: 'Co-Founder and CEO',
      candidateCompany: 'Lokal',
      candidateEmail: 'jani@getlokalapp.com',
    })).toMatchObject({ isRightCompany: true, tag: 'CEO' });

    expect(evaluateContactDeterministic({
      company: 'Lokal App',
      role: 'Backend Engineer',
      companyDomain: 'getlokalapp.com',
      candidateName: 'Riya CTO',
      candidateTitle: 'Chief Technology Officer',
      candidateCompany: 'Lokal',
    })).toMatchObject({ isRightCompany: true, tag: 'CTO' });

    expect(evaluateContactDeterministic({
      company: 'Lokal App',
      role: 'Backend Engineer',
      companyDomain: 'getlokalapp.com',
      candidateName: 'Nitesh Kumar',
      candidateTitle: 'Senior manager - Supply',
      candidateCompany: 'Lokal',
    })).toMatchObject({ isRightCompany: true, tag: 'HM' });

    expect(evaluateContactDeterministic({
      company: 'Lokal App',
      role: 'Backend Engineer',
      companyDomain: 'getlokalapp.com',
      candidateName: 'Priya Nair',
      candidateTitle: 'Technical Recruiter',
      candidateCompany: 'Lokal',
    })).toMatchObject({ isRightCompany: true, tag: 'HR' });
  });
});
