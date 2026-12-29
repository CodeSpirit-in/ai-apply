import type { FormField } from '@applypilot/shared-types';
import { profileForApplication } from '@applypilot/ats-adapters';
import { generateAnswerSchema } from '@applypilot/validation';
import { MockAIProvider, OpenAICompatibleProvider } from '../src/ai/ai-provider';
import { AIService } from '../src/ai/ai.module';
import { answerQuestion, clearAnswerCache } from '../src/ai/quality/answer-engine';
import { buildFactBank } from '../src/ai/quality/fact-bank';
import { mapFormFields } from '../src/ai/quality/form-fill';
import { explainMissingAnswers } from '../../extension/src/lib/form-mapping';
import { experienced } from './form-coverage.spec';

const JD = [
  'About us: Northwind builds a payments platform for small shops.',
  ...Array.from({ length: 40 }, (_, i) => `We have many perks and benefits, number ${i}, for every employee.`),
  'Requirements:',
  '- 3+ years building APIs with Node.js and PostgreSQL',
  '- Experience with ledger reconciliation at scale',
].join('\n');
const job = { title: 'Backend Engineer', company: 'Northwind', description: JD };
const profile = {
  ...experienced,
  preferences: {
    ...experienced.preferences,
    writing: { ...experienced.preferences?.writing, headline: 'Backend engineer for payment systems', careerGoal: 'own a payments service end to end' },
  },
} as typeof experienced;
const resumeData = {
  experiences: [
    { company: 'Orbit', designation: 'Backend Engineer', description: '- Built ledger reconciliation in Node.js and PostgreSQL for 2 million rows a day.' },
  ],
};
const bank = buildFactBank({ profile, resumeData: resumeData as never });
const LONG =
  'Northwind building a payments platform for small shops is what pulls me in. At Orbit I built ledger reconciliation in Node.js and PostgreSQL for 2 million rows a day, so I know how much care is needed when money moves. I also cut sync latency by 40% in the order-sync service, and I would like to bring that habit of measuring first to your backend team. LedgerLite, my own expense tracker, taught me to think about who can touch what, and that is how I would approach the ledger work here.';

class FakeProvider extends MockAIProvider {
  override readonly providerName = 'fake';
  override readonly modelName = 'fake-1';
  prompts: string[] = [];
  active = 0;
  peak = 0;
  constructor(private readonly reply: (prompt: string) => unknown) {
    super();
  }
  override isConfigured() {
    return true;
  }
  override async generateJson(p: { system: string; prompt: string }) {
    this.prompts.push(p.prompt);
    this.peak = Math.max(this.peak, ++this.active);
    await new Promise((r) => setTimeout(r, 5));
    this.active--;
    return { provider: 'fake', model: 'fake-1', data: this.reply(p.prompt) };
  }
}

const answerAll = (prompt: string) => {
  if (prompt.startsWith('Fill each form field')) return { values: {}, evidence: {} };
  if (prompt.startsWith('Answer each application question')) {
    return { answers: Object.fromEntries([...prompt.matchAll(/^\((\w+)\) /gm)].map((m) => [m[1], { answer: LONG, usedFacts: [] }])) };
  }
  return { answer: LONG, usedFacts: [], missing: [] };
};
const field = (id: string, label: string, type = 'textarea', extra: Partial<FormField> = {}): FormField =>
  ({ id, name: id, label, type, required: true, ...extra }) as FormField;

function service(provider: FakeProvider, over: Record<string, unknown> = {}) {
  const logs: unknown[] = [];
  const prisma = {
    userSetting: { findUnique: async () => null },
    subscription: { findFirst: async () => null },
    automationSession: { findMany: async () => [] },
    resume: { findFirst: async () => ({ parsedText: null, parsedData: resumeData }) },
    job: { findUnique: async () => null },
    answerBankEntry: { findMany: async () => [] },
    aiGeneration: { create: async (x: unknown) => void logs.push(x) },
    ...over,
  };
  const svc = new AIService(prisma as never, { getById: async () => profile } as never);
  jest.spyOn(svc, 'getProvider').mockReturnValue(provider);
  return { svc, logs };
}

describe('form filling with a model', () => {
  beforeEach(() => clearAnswerCache());

  it('uses selected resume career facts before profile values and keeps explicitly saved preferences', async () => {
    const provider = new FakeProvider(answerAll);
    const resume = {
      ...resumeData,
      email: 'old@example.org',
      currentDesignation: 'Platform Engineer',
      experienceYears: 5,
      skills: ['Terraform', 'PostgreSQL'],
      educations: [{ institution: 'Example University', degree: 'B.Tech', fieldOfStudy: 'Computer Science' }],
    };
    const { svc } = service(provider, { resume: { findFirst: async () => ({ parsedData: resume }) } });
    const r = await svc.fillForm('u1', {
      profileId: 'p1', resumeId: 'r1', fastOnly: true,
      fields: [
        field('title', 'Current job title', 'text'),
        field('total', 'Total years of experience', 'number'),
        field('school', 'University', 'text', { semanticKey: 'educationSchool' }),
        field('email', 'Email', 'email'),
        field('notice', 'Notice period', 'text'),
      ],
    });
    expect(r.mappedValues).toEqual({ title: 'Platform Engineer', total: '5', school: 'Example University', email: profile.email, notice: profile.noticePeriod });
    expect(provider.prompts).toHaveLength(0);
  });

  it('fills gaps in a resume row only from the matching profile record', () => {
    const saved = { ...profile, experiences: [
      { company: 'Prior Co', designation: 'Analyst', startDate: '2019-01', endDate: '2020-01' },
      { company: 'Current Co', designation: 'Engineer', startDate: '2023-01', description: 'Maintained order sync.' },
    ] };
    const merged = profileForApplication(saved, { experiences: [{ company: 'Current Co', designation: 'Engineer', description: 'Built the ledger.' }] });
    expect(merged.experiences).toEqual([
      { company: 'Current Co', designation: 'Engineer', startDate: '2023-01', description: 'Built the ledger.' },
      saved.experiences[0],
    ]);
  });

  it('recovers exact labelled short values from unstructured resume text with AI disabled', async () => {
    const resumeText = 'Primary cloud platform: Google Cloud Platform\nCRM platform: Salesforce\nCRM platform: HubSpot';
    const result = await mapFormFields([
      field('cloud', 'Primary cloud platform', 'select', { options: ['AWS', 'Google Cloud Platform'] }),
      field('crm', 'CRM platform', 'text'),
    ], { provider: new MockAIProvider(), profile, resumeText, bank: buildFactBank({ profile, resumeText }) });
    expect(result.mappedValues).toEqual({ cloud: 'Google Cloud Platform' });
    expect(result.usedLlm).toBe(false);
    expect(result.missingFields).toEqual(['CRM platform']);
  });

  it('shows the model failure reason for a missing field and preserves an answer the site already has', () => {
    const result = explainMissingAnswers({
      platform: 'GENERIC', totalFields: 2, filledCount: 1, warnings: [], missingFields: ['Additional comments'],
      details: [
        { fieldId: 'comments', label: 'Additional comments', value: '', status: 'MISSING_DATA' },
        { fieldId: 'email', label: 'Email', value: 'arjun@example.com', status: 'FILLED' },
      ],
    }, [
      { id: 'comments', label: 'Additional comments', reason: 'The resume and profile do not contain a relevant example.' },
      { id: 'email', label: 'Email', reason: 'Missing email' },
    ]);
    expect(result.details[0].reason).toBe('The resume and profile do not contain a relevant example.');
    expect(result.details[1]).toMatchObject({ status: 'FILLED', value: 'arjun@example.com' });
  });

  it('drafts a generic text question, recovers a short fact from resume text, and reports unsupported values', async () => {
    const resumeText = 'Skills: Docker and PostgreSQL\nPrimary cloud platform: Google Cloud Platform';
    const facts = { ...resumeData };
    const provider = new FakeProvider((prompt) => {
      if (prompt.startsWith('Fill each form field')) return { values: { cloud: 'Google Cloud Platform', unsupported: 'Salesforce' } };
      if (prompt.startsWith('Answer each application question')) return {
        answers: { comments: { answer: 'At Orbit I built ledger reconciliation with Node.js and PostgreSQL.' }, gap: { answer: null } },
      };
      if (prompt.includes('Question: "Additional comments"')) return { answer: 'At Orbit I built ledger reconciliation with Node.js and PostgreSQL.' };
      return { answer: null };
    });
    const result = await mapFormFields([
      field('comments', 'Additional comments', 'text', { maxLength: 120 }),
      field('gap', 'Describe a machine learning project', 'textarea'),
      field('cloud', 'Primary cloud platform', 'select', { options: ['AWS', 'Google Cloud Platform'] }),
      field('unsupported', 'Primary CRM platform', 'select', { options: ['Salesforce', 'HubSpot'] }),
    ], { provider, profile, job, resumeText, bank: buildFactBank({ profile, resumeData: facts, resumeText }) });
    expect(result.mappedValues).toEqual({
      comments: 'At Orbit I built ledger reconciliation with Node.js and PostgreSQL.',
      cloud: 'Google Cloud Platform',
    });
    expect(result.details.comments).toMatchObject({ type: 'open_ended', source: 'llm' });
    expect(result.missingFields).toEqual(expect.arrayContaining(['Describe a machine learning project', 'Primary CRM platform']));
    expect(result.unanswered.map(({ id }) => id)).toEqual(expect.arrayContaining(['gap', 'unsupported']));
    expect(provider.prompts.some((prompt) => prompt.includes('[resume]') && prompt.includes('Additional comments'))).toBe(true);
  });

  it('sends facts from profile and resume, the job requirements, company and writing profile', async () => {
    const p = new FakeProvider(answerAll);
    await answerQuestion({ label: 'Why do you want to work at Northwind?', fieldType: 'textarea' }, { provider: p, bank, profile, job });
    const [prompt] = p.prompts;
    expect(prompt).toContain('Backend Engineer at Northwind');
    expect(prompt).toContain('ledger reconciliation in Node.js and PostgreSQL for 2 million rows'); // resume only
    expect(prompt).toContain('LedgerLite'); // profile only
    expect(prompt).toContain('Experience with ledger reconciliation at scale'); // last line of a long JD
    expect(prompt).toContain('own a payments service end to end');
    expect(prompt).toContain('Backend engineer for payment systems');
    expect(prompt).not.toMatch(/18 LPA|1800000|30 days|7065273202|arjun@example/);
  });

  it('uses the unsaved posting and character limit when drafting a single answer from the extension', async () => {
    const answer = 'I want to work on payments APIs. At Orbit I built ledger reconciliation in Node.js.';
    const provider = new FakeProvider(() => ({ answer }));
    const request = generateAnswerSchema.parse({
      profileId: '577630d1-108b-4f8f-8dc9-e6c99cf05087', question: 'Why this job?', questionType: 'textarea',
      maxLength: 120, jobTitle: job.title, companyName: job.company, jobDescription: 'Build payments APIs with Node.js.',
    });
    const result = await service(provider).svc.generateAnswer('u1', request);
    expect(result.suggestedAnswer).toBe(answer);
    expect(provider.prompts[0]).toContain('Backend Engineer at Northwind');
    expect(provider.prompts[0]).toContain('at most 120 characters');
  });

  it('scopes explicit, tailored and fallback resume reads to the chosen profile or unassigned files', async () => {
    const findFirst = jest.fn(async (_args: { where: Record<string, unknown> }) => null);
    const { svc } = service(new FakeProvider(answerAll), { resume: { findFirst } });
    await svc.loadWritingContext('u1', 'p1', { jobId: 'j1' });
    await svc.loadWritingContext('u1', 'p1', { resumeId: 'r1' });
    expect(findFirst).toHaveBeenCalledTimes(3);
    for (const [{ where }] of findFirst.mock.calls) {
      expect(where).toMatchObject({ userId: 'u1', OR: [{ profileId: 'p1' }, { profileId: null }] });
    }
  });

  it('adds pay or notice only when the question asks for it', async () => {
    const p = new FakeProvider(answerAll);
    await answerQuestion({ label: 'Describe your availability and how soon you can join us', fieldType: 'textarea' }, { provider: p, bank, profile, job });
    expect(p.prompts[0]).toContain('Notice period: 30 days');
    expect(p.prompts[0]).not.toContain('18 LPA');
  });

  it('answers known fields at once in the fast phase and lists what is left', async () => {
    const p = new FakeProvider(answerAll);
    const { svc, logs } = service(p);
    const res = await svc.fillForm('u1', {
      profileId: 'p1',
      fastOnly: true,
      fields: [field('email', 'Email', 'email'), field('pan', 'PAN Number', 'text'), field('why', 'Why do you want to join us?')],
    });
    expect(res.mappedValues).toEqual({ email: 'arjun@example.com' });
    expect(res.pendingFieldIds).toEqual(['why']);
    expect(res.missingFields).toEqual(['PAN Number']);
    expect(p.prompts).toHaveLength(0);
    expect(logs).toHaveLength(0);
  });

  it('groups many long questions into at most four parallel calls', async () => {
    const p = new FakeProvider(answerAll);
    const fields = Array.from({ length: 12 }, (_, i) => field(`q${i}`, `Why do you want to work at Northwind? (Part ${i})`));
    const res = await mapFormFields([...fields, field('lang', 'Primary backend technology', 'text')], { provider: p, bank, profile, job });
    expect(Object.keys(res.mappedValues)).toHaveLength(12);
    expect(p.prompts).toHaveLength(5); // 4 groups + 1 short batch
    expect(p.peak).toBeLessThanOrEqual(4);
  });

  it('makes one call per good answer and no judge call', async () => {
    const p = new FakeProvider(answerAll);
    const res = await mapFormFields([field('why', 'Why do you want to work at Northwind?')], { provider: p, bank, profile, job });
    expect(res.mappedValues.why).toBe(LONG);
    expect(p.prompts).toHaveLength(1);
    await mapFormFields([field('why', 'Why do you want to work at Northwind?')], { provider: p, bank, profile, job });
    expect(p.prompts).toHaveLength(1); // same question, job and facts: reused
    await mapFormFields([field('why', 'Why do you want to work at Northwind?')], { provider: p, bank, profile, job: { ...job, description: 'Requirements:\n- Payments platform for small shops in Go' } });
    expect(p.prompts).toHaveLength(2); // another job is a new answer
  });

  it('reuses an approved answer for the same company, and never one that names another company', async () => {
    const p = new FakeProvider(answerAll);
    const entry = (companyName: string) => [{ question: 'Why do you want to work here?', answer: LONG, companyName, jobTitle: job.title }];
    const q = { label: 'Why do you want to work here?', fieldType: 'textarea' };
    const same = await answerQuestion(q, { provider: p, bank, profile, job, similarApproved: entry('Northwind') });
    expect(same).toMatchObject({ source: 'answer_bank', answer: LONG });
    expect(p.prompts).toHaveLength(0);
    await answerQuestion(q, { provider: p, bank, profile, job: { ...job, company: 'Contoso' }, similarApproved: entry('Northwind') });
    expect(p.prompts.length).toBeGreaterThan(0);
  });

  it('redrafts for a new job at the same employer and fits short textareas', async () => {
    const q = { label: 'Why do you want to work here?', fieldType: 'textarea' };
    const similarApproved = [{ question: q.label, answer: LONG, companyName: job.company, jobTitle: job.title }];
    const next = { ...job, title: 'Data Analyst', description: 'Analyze merchant trends with SQL.' };
    const provider = new FakeProvider(() => ({ answer: 'I want to analyze merchant trends. My ledger reconciliation work at Orbit involved PostgreSQL.', usedFacts: ['f999'] }));
    const ctx = { provider, bank, profile, job: next, similarApproved };
    expect((await answerQuestion(q, ctx)).source).not.toBe('answer_bank');
    const r = await answerQuestion({ ...q, maxLength: 140 }, ctx);
    expect(r.answer).toContain('merchant trends');
    expect(r.groundedFactIds).toEqual([]);
    expect(provider.prompts.join(' ')).not.toContain(LONG);
  });

  it('leaves generic motivation, unrelated citations and ambiguous subjects for review', async () => {
    const provider = new FakeProvider(() => ({ answer: 'I would love to join Northwind and grow with the team.', values: { k: 'Yes', b: 'Computer Applications' }, evidence: { k: 'f1' } }));
    const r = await mapFormFields([
      field('q', 'Why this role?', 'textarea', { maxLength: 120 }),
      field('k', 'Do you have experience with Kubernetes?', 'radio', { options: ['Yes', 'No'] }),
      field('b', 'Degree specialization', 'select', { options: ['Computer Applications', 'Civil'] }),
      field('c', 'Branch', 'select', { options: ['Computer Applications', 'CSE'] }),
    ], { provider, bank, profile, job });
    expect(r.mappedValues).toEqual({ c: 'CSE' });
    expect(r.unanswered).toHaveLength(3);
  });

  it('does not paste the same paragraph into two distinct custom questions', async () => {
    const provider = new FakeProvider(answerAll);
    const r = await mapFormFields([field('why', 'Why Northwind?'), field('story', 'Describe a project you are proud of')], { provider, bank, profile, job });
    expect(r.mappedValues).toEqual({ why: LONG });
    expect(r.unanswered[0].reason).toContain('repeats');
  });

  it('repairs a true but off-topic technical answer and keeps the selected candidate separate', async () => {
    const q = { label: 'Describe your experience with PostgreSQL', fieldType: 'textarea', maxLength: 180 };
    const good = 'At Orbit I used PostgreSQL for ledger reconciliation on 2 million rows a day.';
    const provider = new FakeProvider((prompt) => ({ answer: prompt.includes('specific technology') ? good : 'At Orbit I cut sync latency by 40%.' }));
    const r = await answerQuestion(q, { provider, bank, profile, job, useCache: true });
    expect(r.answer).toEqual(good);
    expect(provider.prompts).toHaveLength(2);
    const other = { ...profile, id: 'other', experiences: [], projects: [], skills: [], preferences: {} };
    const second = await answerQuestion(q, { provider, bank: buildFactBank({ profile: other }), profile: other, job, useCache: true });
    expect(second.answer).toBeNull();
    expect(second.requiresUserInput).toBe(true);
  });

  it('takes a yes from the model only with a fact behind it, and never its no', async () => {
    const YN = ['Yes', 'No'];
    const p = new FakeProvider(() => ({ values: { a: 'Yes', b: 'Yes', c: 'No' }, evidence: { a: 'f1', b: 'f999' } }));
    const res = await mapFormFields(
      ['a', 'b', 'c'].map((id) => field(id, `Do you have experience with ${id === 'a' ? 'backend services' : id === 'b' ? 'Kubernetes' : 'COBOL'}?`, 'radio', { options: YN })),
      { provider: p, bank, profile, job },
    );
    expect(res.mappedValues).toEqual({ a: 'Yes' });
    expect(res.needsReview).toHaveLength(1);
    expect(res.unanswered.map((u) => u.id)).toEqual(['b', 'c']);
  });

  it('covers both technologies when a custom question asks for both', async () => {
    const partial = 'At Orbit I used PostgreSQL for ledger reconciliation on 2 million rows a day.';
    const complete = 'At Orbit I built ledger reconciliation in Node.js and PostgreSQL for 2 million rows a day.';
    const provider = new FakeProvider((prompt) => ({ answer: prompt.includes('specific technology') ? complete : partial }));
    const question = { label: 'Describe your experience with PostgreSQL and Node.js', fieldType: 'textarea', maxLength: 180 };
    const result = await answerQuestion(question, { provider, bank, profile, job });
    expect(result.answer).toBe(complete);
    expect(provider.prompts).toHaveLength(2);
  });

  it('gives options back exactly as the page wrote them and accepts over-long labels', async () => {
    const { svc } = service(new FakeProvider(answerAll));
    const res = await svc.fillForm('u1', { profileId: 'p1', fields: [field('r', 'Are you willing to relocate?', 'radio', { options: ['  Yes ', 'No'] })] });
    expect(res.mappedValues.r).toBe('  Yes ');
  });

  it('does not ask a model to choose demographics, consent or unknown facts for the user', async () => {
    const p = new FakeProvider(() => ({ selectedOption: 'General' }));
    const pick = jest.spyOn(p, 'selectBestOption');
    const { svc } = service(p);
    for (const [label, options] of [
      ['Caste Category', ['General', 'OBC', 'SC', 'ST']],
      ['I agree to the terms and conditions', ['Yes', 'No']],
      ['Have you ever been convicted of a crime?', ['Yes', 'No']],
    ] as const) {
      expect((await svc.selectOption('u1', { profileId: 'p1', label, desiredValue: '', options: [...options] })).selectedOption).toBeNull();
    }
    expect((await svc.selectOption('u1', { label: 'Degree', desiredValue: 'B.Tech', options: ["Bachelor's Degree", "Master's Degree"] })).selectedOption).toBe("Bachelor's Degree");
    expect(pick).not.toHaveBeenCalled();
  });

  it('prefers the precise study alias regardless of order and never guesses a nearby major', async () => {
    const p = new FakeProvider(() => ({ selectedOption: 'Computer Applications' }));
    const { svc } = service(p);
    const options = ['Computer Applications', 'Computer Engineering', 'Computer Science', 'Computer Science and Engineering'];
    for (const list of [options, [...options].reverse()]) {
      const r = await svc.selectOption('u1', { label: 'Major', desiredValue: 'CSE', options: list });
      expect(r.selectedOption).toBe('Computer Science and Engineering');
    }
    const items = [
      { id: 'a', label: 'Discipline', desiredValue: 'CSE', options: options.slice(0, 2) },
      { id: 'b', label: 'Academic subject', desiredValue: 'Computer Science', options: ['CSE (AI)', 'CSE (Cybersecurity)'] },
      { id: 'c', label: 'Branch', desiredValue: 'ECE', options: ['Electrical and Electronics', 'Electronics & Communication Engineering'] },
      { id: 'd', label: 'Major', desiredValue: 'CSE', options: ['CSE (AI)', 'Computer Science & Engineering (CSE)'] },
      { id: 'e', label: 'Degree', desiredValue: 'B.Tech', options: ['Bachelor of Engineering', 'Bachelor of Technology'] },
      { id: 'f', label: 'Major', desiredValue: 'CSE', options: ['CSE (AI)', 'IT'] },
    ];
    expect((await svc.selectOptionsBatch('u1', { profileId: 'p1', items })).selectedOptions)
      .toEqual([null, null, items[2].options[1], items[3].options[1], items[4].options[1], null]);
    expect(p.prompts).toHaveLength(0);
  });

  it('never sends the raw profile from the provider-level form methods', async () => {
    const p = new OpenAICompatibleProvider('test-key', 'https://llm.invalid/v1', 'openai', 'm');
    const sent: Array<{ prompt: string; maxTokens?: number }> = [];
    jest.spyOn(p, 'generateJson').mockImplementation(async (x) => {
      sent.push(x);
      return { provider: 'openai', model: 'm', data: {} };
    });
    const params = { profile, jobTitle: job.title, companyName: job.company, jobDescription: JD };
    await p.mapFullForm({ ...params, fields: [field('lang', 'Primary backend technology', 'text')] });
    await p.generateAnswer({ ...params, question: 'What is your main backend skill?' });
    expect(sent).toHaveLength(2);
    for (const s of sent) {
      expect(s.prompt).toContain('Experience with ledger reconciliation at scale');
      expect(s.prompt).not.toMatch(/18 LPA|1800000|30 days|7065273202|noticePeriod|eeo/);
      expect(s.maxTokens).toBeLessThanOrEqual(2000);
    }
  });

  it('uses resume text to resolve remaining options and resume-proven yes/no fields while keeping private lines out', async () => {
    const resumeText = [
      'Shivam Tiwari',
      'shivam@example.com | +91 7065273202',
      'Expected salary: 18 LPA | Notice period: 30 days',
      'Skills: Docker, Kubernetes, PostgreSQL',
      'Cloud: Google Cloud Platform (GKE)',
      'Education: B.Tech in Computer Science, AKTU, Noida',
    ].join('\n');

    // 1. selectOption uses resumeText when desiredValue is empty (never for EEO/consent/yes_no)
    const pOpt = new FakeProvider(() => ({ selectedOption: 'Google Cloud Platform' }));
    const pickSpy = jest
      .spyOn(pOpt, 'selectBestOption')
      .mockResolvedValue({ provider: 'fake', model: 'fake-1', data: { selectedOption: 'Google Cloud Platform' } });
    const { svc: optSvc } = service(pOpt, {
      resume: { findFirst: async () => ({ parsedText: resumeText, parsedData: resumeData }) },
    });
    const pickRes = await optSvc.selectOption('u1', {
      profileId: 'p1',
      label: 'Primary Cloud Platform',
      desiredValue: '',
      options: ['AWS', 'Azure', 'Google Cloud Platform'],
    });
    expect(pickRes.selectedOption).toBe('Google Cloud Platform');
    expect(pickSpy).toHaveBeenCalledWith(expect.objectContaining({ resumeText }));

    // Still blocks EEO/consent/yes_no even when resumeText is present
    expect((await optSvc.selectOption('u1', { profileId: 'p1', label: 'Gender', desiredValue: '', options: ['Male', 'Female'] })).selectedOption).toBeNull();
    expect((await optSvc.selectOption('u1', { profileId: 'p1', label: 'Do you agree to terms?', desiredValue: '', options: ['Yes', 'No'] })).selectedOption).toBeNull();

    // 2. mapFormFields includes sanitized resume excerpt even with >= 4 facts and accepts evidence: 'resume' for verified skill
    const pFill = new FakeProvider((prompt) => {
      expect(prompt).toContain('RESUME TEXT (verified):');
      expect(prompt).toContain('Docker');
      expect(prompt).not.toMatch(/7065273202|18 LPA|30 days|shivam@example\.com/i);
      return { values: { k8s: 'Yes', ghost: 'Yes' }, evidence: { k8s: 'resume', ghost: 'resume' } };
    });
    const bankWithResume = buildFactBank({ profile, resumeData: resumeData as never, resumeText });
    const filled = await mapFormFields(
      [
        field('k8s', 'Do you have experience with Kubernetes?', 'radio', { options: ['Yes', 'No'] }),
        field('ghost', 'Do you have experience with Salesforce?', 'radio', { options: ['Yes', 'No'] }),
      ],
      { provider: pFill, bank: bankWithResume, profile, job, resumeText },
    );
    expect(filled.mappedValues.k8s).toBe('Yes');
    expect(filled.mappedValues.ghost).toBeUndefined();
  });

  it('batches selectOptionsBatch into one LLM call using resumeData + resumeText and caches repeats while blocking EEO/consent', async () => {
    const resumeText = 'Cloud: Google Cloud Platform (GKE)\nLanguages: English, Hindi';
    const parsedData = {
      ...resumeData,
      skills: ['Docker', 'Kubernetes', 'GCP'],
    };
    const pBatch = new FakeProvider(() => ({
      selections: {
        cloud: 'Google Cloud Platform',
        lang: 'Hindi',
      },
    }));
    const genSpy = jest.spyOn(pBatch, 'generateJson');
    const { svc } = service(pBatch, {
      resume: { findFirst: async () => ({ id: 'r1', parsedText: resumeText, parsedData }) },
    });

    const items = [
      { id: 'cloud', label: 'Primary Cloud Platform', desiredValue: '', options: ['AWS', 'Azure', 'Google Cloud Platform'] },
      { id: 'lang', label: 'Preferred Language', desiredValue: '', options: ['French', 'Hindi', 'Spanish'] },
      { id: 'direct', label: 'Degree', desiredValue: 'B.Tech', options: ['B.Tech', 'M.Tech'] },
      { id: 'eeo', label: 'Gender', desiredValue: '', options: ['Male', 'Female'] },
      { id: 'consent', label: 'I agree to the terms and conditions', desiredValue: '', options: ['Yes', 'No'] },
    ];

    const first = await svc.selectOptionsBatch('u1', { profileId: 'p1', items });
    expect(first.selectedOptions).toEqual(['Google Cloud Platform', 'Hindi', 'B.Tech', null, null]);
    expect(genSpy).toHaveBeenCalledTimes(1);
    const sentPrompt = genSpy.mock.calls[0][0].prompt;
    expect(sentPrompt).toContain('Google Cloud Platform');
    expect(sentPrompt).not.toContain('Gender');
    expect(sentPrompt).not.toContain('terms and conditions');

    // Second identical batch hits cache — zero extra LLM calls.
    const second = await svc.selectOptionsBatch('u1', { profileId: 'p1', items });
    expect(second.selectedOptions).toEqual(['Google Cloud Platform', 'Hindi', 'B.Tech', null, null]);
    expect(second.cachedCount).toBe(2);
    expect(genSpy).toHaveBeenCalledTimes(1);
  });
});
