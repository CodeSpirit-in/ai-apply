import type { CandidateProfileDto } from '@applypilot/shared-types';
import { MockAIProvider } from '../src/ai/ai-provider';
import { buildFactBank } from '../src/ai/quality/fact-bank';
import { fillTemplate, renderOutreachTemplate, sentenceDiff, STARTER_OUTREACH_TEMPLATES, writeOutreach } from '../src/ai/quality/email-engine';

const profile = {
  id: 'p1',
  userId: 'u1',
  fullName: 'Arjun Rao',
  email: 'arjun@example.com',
  phone: '+91 98765 43210',
  currentDesignation: 'Backend Engineer',
  experienceYears: 3,
  isDefault: true,
  skills: [{ name: 'Node.js' }, { name: 'PostgreSQL' }],
  experiences: [
    {
      company: 'Orbit',
      designation: 'Software Engineer',
      isCurrent: true,
      description: '- Built the order-sync service in Node.js and PostgreSQL, cutting sync latency by 40%.',
    },
  ],
  projects: [{ title: 'LedgerLite', description: 'Expense tracker with role-based access.', technologies: ['Redis'] }],
  preferences: { writing: { voice: 'friendly' } },
} as unknown as CandidateProfileDto;
const bank = buildFactBank({ profile });

function fake(reply: (call: number, prompt: string) => unknown) {
  const calls: string[] = [];
  const p = new MockAIProvider() as MockAIProvider & { calls: string[] };
  Object.assign(p, {
    providerName: 'fake',
    modelName: 'fake-1',
    calls,
    isConfigured: () => true,
    generateJson: async (params: { prompt: string }) => {
      calls.push(params.prompt);
      return { provider: 'fake', model: 'fake-1', data: reply(calls.length, params.prompt) };
    },
  });
  return p;
}

const base = {
  channel: 'EMAIL' as const,
  intent: 'COLD' as const,
  recruiterName: 'Priya Shah',
  company: 'Northwind',
  roleTitle: 'Backend Engineer',
  contextKind: 'JD' as const,
  context: 'Northwind builds payments APIs. You will work on Node.js and PostgreSQL services.',
};

const goodBody = `Hi Priya,

I saw the Backend Engineer opening at Northwind and your focus on payments APIs caught my eye. At Orbit I built the order-sync service in Node.js and PostgreSQL, and sync latency dropped by 40%, so I know how much reliability matters when money moves.

Outside work I built LedgerLite, an expense tracker with role-based access, which taught me to think about who can touch what.

My resume is attached. Would you be open to a short call this week?

Best regards,
Arjun Rao`;

describe('templates', () => {
  it('preserves a custom referral template while filling the recipient role and the application link', () => {
    const result = renderOutreachTemplate({
      ...base,
      intent: 'REFERRAL',
      recipientRole: 'Payments Engineer',
      applicationUrl: 'https://jobs.example.org/backend',
      attachResume: false,
      template: {
        mode: 'asis',
        subject: 'Question about {{role}}',
        body: 'Hi {{recruiter_first_name}},\n\nI saw that you are a {{recipient_role}} at {{company}}.\n\nWould you consider referring me for this opening?\n\n{{application_url}}',
      },
    }, { profile, bank });
    expect(result.draft).toMatchObject({
      subject: 'Question about Backend Engineer',
      body: 'Hi Priya,\n\nI saw that you are a Payments Engineer at Northwind.\n\nWould you consider referring me for this opening?\n\nhttps://jobs.example.org/backend',
      mode: 'template-filled',
    });
  });

  it('fills variables and tidies a missing recruiter name', () => {
    expect(fillTemplate('Hi {{recruiter_first_name}}, I am {{my_name}} applying to {{company}}.', { recruiter_first_name: 'Priya', my_name: 'Arjun', company: 'Northwind' }).text).toBe('Hi Priya, I am Arjun applying to Northwind.');
    expect(fillTemplate('Hi {{recruiter_first_name}},\nHello', {}).text).toBe('Hi,\nHello');
  });

  it('reports variables it cannot fill instead of sending a raw placeholder', () => {
    expect(fillTemplate('At {{company}} for {{role}} {{nonsense}}', { company: 'Northwind' }).unresolved).toEqual(expect.arrayContaining(['role', 'nonsense']));
    expect(fillTemplate('Hi {{first-name}}, at {{company', {}).unresolved).toEqual(['first-name', 'unclosed placeholder']);
  });

  it('renders every email starter even when the recruiter and role details are missing', () => {
    const minimal = { ...profile, experiences: [], projects: [], skills: [] };
    const minimalBank = buildFactBank({ profile: minimal });
    for (const starter of STARTER_OUTREACH_TEMPLATES.filter((t) => t.channel === 'EMAIL')) {
      const result = renderOutreachTemplate(
        { channel: 'EMAIL', contextKind: 'NONE', intent: starter.intent, attachResume: false, template: { ...starter, mode: 'asis' } },
        { profile: minimal, bank: minimalBank },
      );
      expect(result.error).toBeUndefined();
      expect(result.draft?.subject).toBeTruthy();
      expect(result.draft?.body).toMatch(/^Hi,\n/);
      expect(result.draft?.body).toContain('Arjun Rao');
      expect(result.draft?.body).not.toMatch(/\{\{|^•|Portfolio:|attached|undefined|\bat\s*[.!?]/im);
    }
  });

  it('selects the strongest role evidence, uses the recruiter’s name and only mentions a requested attachment', () => {
    const senior = {
      ...profile,
      experiences: [
        { company: 'RetailCo', designation: 'Store associate', description: 'Helped customers with retail returns.' },
        ...(profile.experiences ?? []),
      ],
    };
    const starter = STARTER_OUTREACH_TEMPLATES[0];
    const result = renderOutreachTemplate(
      { ...base, recruiterName: 'Dr. Priya Shah', attachResume: true, template: { ...starter, mode: 'asis' } },
      { profile: senior, bank: buildFactBank({ profile: senior }) },
    );
    expect(result.draft?.subject).toBe('Backend Engineer at Northwind | Node.js and PostgreSQL');
    expect(result.draft?.body).toContain('Hi Priya,');
    expect(result.draft?.body).toContain('cutting sync latency by 40%');
    expect(result.draft?.body).toContain("I've attached my resume.");
    expect(result.draft?.body).not.toMatch(/RetailCo|already applied|recently applied/i);
  });

  it.each(['starter-cold-direct', 'starter-cold-founder', 'starter-cold-proof', 'starter-linkedin-founder', 'starter-linkedin-manager', 'starter-linkedin-dm'])('keeps the role, evidence and one ask easy to scan for %s', (id) => {
    const starter = STARTER_OUTREACH_TEMPLATES.find((t) => t.id === id)!;
    const result = renderOutreachTemplate({ ...base, channel: starter.channel, template: { ...starter, mode: 'asis' }, attachResume: false }, { profile, bank });
    const body = result.draft!.body;
    const lines = body.split('\n\n');
    expect(lines[0]).toBe('Hi Priya,');
    expect(lines[id.endsWith('founder') ? 1 : 2]).toContain('40%');
    expect(lines[id.endsWith('founder') ? 2 : 1]).toContain('Backend Engineer role at Northwind');
    expect(lines.at(-2)).toMatch(/^[^?\n]+\?$/);
    expect(body.match(/\?/g)).toHaveLength(1);
    expect(body).not.toMatch(/attached|\{\{|undefined/);
    if (starter.channel === 'LINKEDIN') expect(body).not.toMatch(/•|Best,|Thanks,/);
  });

  it('switches the proof and subject for the same candidate applying to different jobs', () => {
    const changing = { ...profile, projects: [{ title: 'Cart Insights', description: 'Analyzed checkout trends in SQL and built a weekly dashboard in Tableau.', technologies: ['SQL', 'Tableau'] }] };
    const ctx = { profile: changing, bank: buildFactBank({ profile: changing }) };
    for (const id of ['starter-cold-proof', 'starter-cold-founder', 'starter-linkedin-dm', 'starter-linkedin-founder']) {
      const starter = STARTER_OUTREACH_TEMPLATES.find((t) => t.id === id)!;
      const params = { ...base, channel: starter.channel, template: { ...starter, mode: 'asis' as const } };
      const backend = renderOutreachTemplate(params, ctx).draft!;
      const data = renderOutreachTemplate({ ...params, roleTitle: 'Data Analyst', context: 'Use SQL and Tableau to report on checkout trends.' }, ctx).draft!;
      expect(backend.body).toContain('40%');
      expect(backend.body).not.toContain('Cart Insights');
      expect(data.body).toContain('Cart Insights');
      expect(data.body).not.toMatch(/Orbit|40%/);
      if (starter.channel === 'EMAIL') expect(data.subject).toMatch(/Data Analyst.*Tableau/);
    }
  });

  it('diffs by sentence', () => {
    const d = sentenceDiff('I like APIs. I am free on Monday.', 'I like APIs. I built LedgerLite last year.');
    expect(d).toEqual(
      expect.arrayContaining([
        { type: 'added', text: 'I built LedgerLite last year.' },
        { type: 'removed', text: 'I am free on Monday.' },
      ]),
    );
  });
});

describe('writeOutreach', () => {
  it('writes a grounded email with subject options and no template flag', async () => {
    const provider = fake(() => ({ subject: 'Backend Engineer - order-sync on Node.js and PostgreSQL', subjects: ['Backend Engineer - payments APIs', 'Quick intro for the Backend Engineer role'], body: goodBody }));
    const out = await writeOutreach(base, { provider, bank, profile });
    expect(out?.mode).toBe('generated');
    expect(out?.body).toContain('40%');
    expect(out?.subjectOptions.length).toBeGreaterThanOrEqual(2);
    expect(out?.body).toContain('eye.\n\nAt Orbit');
    expect(out?.body).toContain('attached.\n\nWould you');
    // sensitive data never goes to the model
    expect(provider.calls.join('\n')).not.toMatch(/98765/);
  });

  it('retries with feedback when the first draft invents facts', async () => {
    const bad = goodBody.replace('40%', '85%').replace('Node.js and PostgreSQL', 'Kafka');
    const provider = fake((call) => ({ subject: 'Backend Engineer at Northwind', subjects: [], body: call === 1 ? bad : goodBody }));
    const out = await writeOutreach(base, { provider, bank, profile });
    expect(out?.body).toContain('40%');
    expect(out?.quality.attempts).toBe(2);
    expect(provider.calls[1]).toMatch(/Fix this/);
  });

  it('returns null (caller falls back) when the model keeps inventing, or there is no real provider', async () => {
    const provider = fake(() => ({ subject: 'x', subjects: [], body: goodBody.replace('40%', '85%') }));
    expect(await writeOutreach(base, { provider, bank, profile })).toBeNull();
    expect(await writeOutreach(base, { provider: new MockAIProvider(), bank, profile })).toBeNull();
  });

  it('follow-up uses a shorter length and the intent guide', async () => {
    const provider = fake(() => ({
      subject: 'Following up: Backend Engineer',
      subjects: [],
      body: 'Hi Priya,\n\nFollowing up on my note about the Backend Engineer role at Northwind. Since I wrote, I finished moving the Orbit order-sync service fully onto PostgreSQL, which cut sync latency by 40%. Happy to share more detail if useful, and I understand if the timing is not right.\n\nThanks,\nArjun Rao',
    }));
    const out = await writeOutreach({ ...base, intent: 'FOLLOW_UP' }, { provider, bank, profile });
    expect(out).not.toBeNull();
    expect(provider.calls[0]).toMatch(/Follow-up/);
  });

  it('requests 3 distinct subject angles, safe 200-char LinkedIn note target, and fresher-aware facts', async () => {
    const fresherProfile = {
      ...profile,
      experienceYears: 0,
      experiences: [],
      educations: [{ institution: 'NIT Trichy', degree: 'B.Tech', fieldOfStudy: 'CSE', endDate: '2026', grade: '8.7 CGPA' }],
      achievements: [{ title: 'Winner, Smart India Hackathon 2025', description: 'Built offline triage app.' }],
    } as unknown as CandidateProfileDto;
    const fresherBank = buildFactBank({ profile: fresherProfile });

    const emailProvider = fake(() => ({
      subject: 'LedgerLite (Redis) | Backend Intern at Northwind',
      subjects: ['Backend Intern at Northwind', 'Quick question about payments APIs'],
      body: 'Hi Priya,\n\nI am applying for the Backend Engineer role at Northwind. I built LedgerLite, an expense tracker with role-based access in Redis, and won Smart India Hackathon 2025.\n\nMy resume is attached. Would you be open to a quick chat?\n\nBest regards,\nArjun Rao',
    }));
    await writeOutreach(base, { provider: emailProvider, bank: fresherBank, profile: fresherProfile });
    expect(emailProvider.calls[0]).toContain('proof-led');
    expect(emailProvider.calls[0]).toContain('NIT Trichy');
    expect(emailProvider.calls[0]).toContain('Smart India Hackathon');

    const noteProvider = fake(() => ({
      subject: '',
      subjects: [],
      body: 'Hi Priya, applying for Backend Engineer at Northwind. Built LedgerLite with Redis. Would love to connect.',
    }));
    await writeOutreach({ ...base, channel: 'LINKEDIN', variant: 'note' }, { provider: noteProvider, bank: fresherBank, profile: fresherProfile });
    expect(noteProvider.calls[0]).toContain('AT MOST 200 characters');
  });

  describe('user template', () => {
    const tpl = `Hi {{recruiter_first_name}},\n\nI am interested in the {{role}} position at {{company}}. I have worked on backend services for a few years and I think I could be a good fit.\n\nThanks,\n{{my_name}}`;

    it('as-is only fills variables and never calls the model', async () => {
      const provider = fake(() => ({}));
      const out = await writeOutreach({ ...base, template: { body: tpl, subject: 'Application: {{role}}', mode: 'asis' } }, { provider, bank, profile });
      expect(provider.calls.length).toBe(0);
      expect(out?.mode).toBe('template-filled');
      expect(out?.body).toContain('Hi Priya,');
      expect(out?.body).toContain('Backend Engineer position at Northwind');
      expect(out?.subject).toBe('Application: Backend Engineer');
    });

    it('as-is flags claims in the template that are not in the profile, but keeps them', async () => {
      const out = await writeOutreach(
        { ...base, template: { body: 'Hi {{recruiter_first_name}}, I led a team of 20 engineers at Google.', mode: 'asis' } },
        { provider: fake(() => ({})), bank, profile },
      );
      expect(out?.body).toContain('led a team of 20');
      expect(out?.userClaimWarnings?.length).toBeGreaterThan(0);
    });

    it('improve keeps the structure and adds a grounded specific; shows what changed', async () => {
      const improved = `Hi Priya,\n\nI am interested in the Backend Engineer position at Northwind. At Orbit I built the order-sync service in Node.js and PostgreSQL, cutting sync latency by 40%, and I think that fits your payments work.\n\nThanks,\nArjun Rao`;
      const provider = fake(() => ({ subject: 'Backend Engineer application', subjects: [], body: improved }));
      const out = await writeOutreach({ ...base, template: { body: tpl, mode: 'improve' } }, { provider, bank, profile });
      expect(out?.mode).toBe('template-improved');
      expect(out?.body.startsWith('Hi Priya,')).toBe(true);
      expect(out?.changes?.some((c) => c.type === 'added' && c.text.includes('40%'))).toBe(true);
      expect(provider.calls[0]).toContain('IMPROVE RULES');
      expect(provider.calls[0]).toContain('Hi Priya,'); // variables filled before the model sees the text
    });

    it('improve rejects invented additions and restructuring', async () => {
      const invented = `Hi Priya,\n\nI am interested in the Backend Engineer position at Northwind. At Orbit I scaled the platform to 5M users with Kafka.\n\nThanks,\nArjun Rao`;
      const provider = fake(() => ({ subject: 's', subjects: [], body: invented }));
      expect(await writeOutreach({ ...base, template: { body: tpl, mode: 'improve' } }, { provider, bank, profile })).toBeNull();
    });

    it('returns null when a template variable cannot be filled', async () => {
      const out = await writeOutreach({ ...base, company: undefined, template: { body: 'I like {{company}}.', mode: 'improve' } }, { provider: fake(() => ({})), bank, profile });
      expect(out).toBeNull();
    });
  });
});

describe('what reaches the email prompt', () => {
  const rich = {
    ...profile,
    experienceYears: 4,
    expectedSalary: '32 LPA',
    noticePeriod: '60 days',
    experiences: [
      { company: 'Orbit', designation: 'Software Engineer', isCurrent: true, description: '- Built the order-sync service in Node.js and PostgreSQL, cutting sync latency by 40%.\n- Organised the yearly office picnic for the whole floor.' },
      { company: 'PixelWorks', designation: 'Web Developer', description: '- Designed landing pages in Figma for retail brands.\n- Wrote newsletters for the marketing desk every month.' },
      { company: 'Kirana', designation: 'Intern', description: '- Typed invoices into a spreadsheet for the shop owners.' },
    ],
    preferences: {
      personal: { birthday: '1999-04-12' },
      eeo: { gender: 'Male', ethnicity: 'Asian' },
      writing: {
        voice: 'direct',
        headline: 'Backend engineer who likes boring, reliable systems',
        aboutMe: 'I enjoy untangling slow queries. My current CTC is 24 LPA. Call me on +91 98765 43210.',
        careerGoal: 'I want to own a payments backend end to end.',
        industriesOfInterest: ['fintech'],
        signature: 'Arjun Rao | linkedin.com/in/arjunrao',
        sampleWriting: ['Quick one: the retry bug is fixed. Turns out the queue was fine, my timeout was not.'],
        bannedPhrases: ['circle back'],
      },
    },
  } as unknown as CandidateProfileDto;
  const tailored = { experiences: [{ company: 'Orbit', designation: 'Software Engineer', description: 'Built the payments-ready order-sync service in Node.js and PostgreSQL, cutting sync latency by 40%.' }] };
  const richBank = buildFactBank({ profile: rich, resumeData: tailored as never });
  const boilerplate = Array.from({ length: 60 }, (_, i) => `Our office number ${i + 1} has a nice view and friendly plants for everyone.`).join('\n');
  const longJd = `Northwind builds payments APIs.\n${boilerplate}\nRequirements:\n- You will run Node.js and PostgreSQL services in production with Kafka.\nWe are an equal opportunity employer regardless of gender.`;
  const reply = () => ({ subject: 'Backend Engineer at Northwind: order-sync work', subjects: [], body: goodBody });

  it('sends ranked facts, the tailored wording, the writing profile and late JD requirements', async () => {
    const provider = fake(reply);
    const out = await writeOutreach({ ...base, context: longJd, recentMessages: ['Hi Sam,\n\nSaw your opening for a data person.'] }, { provider, bank: richBank, profile: rich });
    const p = provider.calls[0];
    expect(provider.calls).toHaveLength(1);
    // facts: best one first, tailored resume wording wins over the near-identical profile bullet
    expect(p.split('FACTS (most relevant')[1].split('\n')[1]).toContain('payments-ready order-sync service');
    expect(p.match(/cutting sync latency by 40%/g)).toHaveLength(1);
    expect(p).not.toContain('Typed invoices');
    // writing profile
    for (const s of ['plain and brisk', 'boring, reliable systems', 'untangling slow queries', 'own a payments backend', 'fintech', 'the retry bug is fixed', 'circle back', 'saw your opening for']) expect(p).toContain(s);
    // JD: the requirement at the very end survives, and unlisted tech is ruled out up front
    expect(longJd.length).toBeGreaterThan(3500);
    expect(p).toContain('You will run Node.js and PostgreSQL services');
    expect(p).toMatch(/has NOT listed them[^\n]*Kafka/);
    // private data never leaves
    expect(p).not.toMatch(/98765|LPA|60 days|1999|Asian|\bMale\b|arjun@example\.com|linkedin\.com/);
    // the saved signature is used once, instead of the model's own sign-off
    expect(out?.body.endsWith('Best regards,\nArjun Rao | linkedin.com/in/arjunrao')).toBe(true);
    expect(out?.body.match(/Best regards/g)).toHaveLength(1);
  });

  it('uses the tone picked for this message over the saved voice', async () => {
    const provider = fake(reply);
    await writeOutreach({ ...base, tone: 'friendly' }, { provider, bank: richBank, profile: rich });
    expect(provider.calls[0]).toContain('warm and conversational');
  });

  it('gives each message kind its own guide, length and subjects', async () => {
    const seen = new Set<string>();
    for (const intent of ['COLD', 'REFERRAL', 'FOLLOW_UP', 'THANK_YOU', 'REPLY'] as const) {
      const provider = fake(() => ({ subject: '', subjects: [], body: '' }));
      await writeOutreach({ ...base, intent, conversation: [{ from: 'them', text: 'Can you share your GitHub?' }] }, { provider, bank: richBank, profile: rich });
      const p = provider.calls[0];
      expect(p).toContain(`Intent: ${intent}.`);
      expect(p).toContain('Can you share your GitHub?');
      seen.add(`${p.match(/Email body of \d+-\d+/)?.[0]}|${p.match(/"subjects": \[[^\]]+/)?.[0]}`);
    }
    expect(seen.size).toBe(5);
  });
});

describe('model calls', () => {
  it('rewrites cold drafts that imply an unconfirmed application or prior discussion', async () => {
    const falseOpening = goodBody.replace('I saw the Backend Engineer opening', 'As we discussed, I already applied for the Backend Engineer opening');
    const provider = fake((call) => ({ subject: 'Backend Engineer | Node.js', body: call === 1 ? falseOpening : goodBody }));
    const out = await writeOutreach(base, { provider, bank, profile });
    expect(provider.calls[1]).toContain('has not confirmed a submitted application');
    expect(provider.calls[1]).toContain('without implying a prior conversation');
    expect(out?.body).toContain('40%');
    expect(out?.body).not.toMatch(/already applied|we discussed/i);
  });

  it('requires a specific example when naming a past employer adds no evidence', async () => {
    const vague = "Hi Priya,\n\nI'm interested in your Backend Engineer opening at Northwind. I worked at Orbit and would bring a thoughtful approach to the role.\n\nWould you be open to a short call?";
    const provider = fake((call) => ({ subject: 'Backend Engineer at Northwind', body: call === 1 ? vague : goodBody }));
    const out = await writeOutreach(base, { provider, bank, profile });
    expect(provider.calls[1]).toContain('one concrete achievement');
    expect(out?.body).toContain('40%');
  });
  it('a good first draft costs exactly one call', async () => {
    const provider = fake(() => ({ subject: 'Backend Engineer - order-sync work', subjects: [], body: goodBody }));
    const out = await writeOutreach(base, { provider, bank, profile });
    expect(provider.calls).toHaveLength(1);
    expect(out?.quality).toMatchObject({ attempts: 1, passed: true, issues: [] });
  });

  it('never makes more than two', async () => {
    const provider = fake(() => ({ subject: 'x', subjects: [], body: goodBody.replace('40%', '85%') }));
    await writeOutreach(base, { provider, bank, profile });
    expect(provider.calls).toHaveLength(2);
  });

  it('replaces invented subjects locally and only offers fact-checked ones', async () => {
    const provider = fake(() => ({ subject: 'Cut costs by 85% with Kafka', subjects: ['Order-sync in Node.js | Backend Engineer', 'I scaled Kubernetes at 10M users'], body: goodBody }));
    const out = await writeOutreach(base, { provider, bank, profile });
    expect(provider.calls).toHaveLength(1);
    expect(out?.subject).toBe('Order-sync in Node.js | Backend Engineer');
    expect(out?.subjectOptions).toEqual(['Order-sync in Node.js | Backend Engineer']);
  });

  it('asks for one rewrite when the draft is generic: no company, no proof, no ask', async () => {
    const generic = `Hi Priya,\n\n${'This opening looks interesting and my background fits what is needed for it quite well overall. '.repeat(5)}\n\nMy resume is attached.`;
    const provider = fake((call) => ({ subject: 'Hello', subjects: [], body: call === 1 ? generic : goodBody }));
    const out = await writeOutreach(base, { provider, bank, profile });
    expect(provider.calls).toHaveLength(2);
    expect(provider.calls[1]).toMatch(/name the company \(Northwind\).*concrete achievement.*clear, low-pressure ask/);
    expect(out?.body).toContain('40%');
  });
});
