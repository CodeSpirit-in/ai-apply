import {
  classifyJobRole,
  getRoleSearchTerms,
  getRoleSearchVariants,
  JOB_ROLE_CATEGORIES,
  matchesRoleTitle,
  normalizeJobTitle,
} from '@applypilot/config';
import type { JobDetails } from '@applypilot/shared-types';
import { JobSourcesService } from '../src/job-sources/job-sources.module';
import { JobsController, JobsService } from '../src/jobs/jobs.module';
import { jobClassificationData } from '../src/jobs/job-filter';

const posting = (title: string, id: string, fields: Partial<JobDetails> = {}): JobDetails => ({
  title,
  description: title,
  companyName: 'Example',
  applicationUrl: `https://jobs.example.com/${id}`,
  sourcePlatform: 'MANUAL',
  ...fields,
});

describe('ATS role discovery', () => {
  afterEach(() => jest.restoreAllMocks());

  const examples = [
    ['Senior Front-End Engineer', 'SOFTWARE'],
    ['Full-Stack Engineer Intern', 'SOFTWARE'],
    ['Software Development Intern', 'SOFTWARE'],
    ['ML Research Intern', 'AI_ML'],
    ['Gen AI Research Intern', 'AI_ML'],
    ['Mobile Software Engineering Intern', 'MOBILE'],
    ['BIOS Validation Intern', 'HARDWARE'],
    ['Business Reporting Intern', 'DATA_ANALYTICS'],
    ['Product Data Analyst Intern', 'PRODUCT_ANALYTICS'],
    ['Product Insights Intern', 'PRODUCT_ANALYTICS'],
    ['PM Intern', 'PRODUCT'],
    ['Product Owner', 'PRODUCT'],
    ['SRE', 'INFRASTRUCTURE'],
    ['Security Operations Analyst', 'SECURITY'],
    ['Data Science Intern', 'DATA_SCIENCE'],
    ['Analytics Engineering Intern', 'DATA_ENGINEERING'],
    ['SDET Intern', 'QA'],
    ['Product Designer', 'DESIGN'],
    ['Technical Support Specialist', 'IT_SUPPORT'],
    ['Sales Intern', 'SALES'],
    ['Customer Success Lead', 'CUSTOMER_SUCCESS'],
    ['Digital Marketing Intern', 'MARKETING'],
    ['Talent Acquisition Coordinator', 'PEOPLE'],
    ['Financial Analyst', 'FINANCE'],
    ['Compliance Officer', 'LEGAL'],
    ['Supply Chain Analyst', 'SUPPLY_CHAIN'],
    ['Business Analyst', 'STRATEGY'],
    ['Program Manager', 'OPERATIONS'],
    ['Clinical Research Associate', 'HEALTH_SCIENCE'],
    ['Mechanical Engineer', 'INDUSTRIAL'],
    ['Instructional Designer', 'EDUCATION'],
  ];

  it('classifies representative titles across every role category', () => {
    const expected = new Set(examples.map(([, id]) => id));
    expect(expected).toEqual(new Set(JOB_ROLE_CATEGORIES.map(({ id }) => id)));
    for (const [title, category] of examples) expect(classifyJobRole(title)?.id).toBe(category);
  });

  it('classifies specialized and alternate titles from the audit', () => {
    const cases = [
      ['Java Developer', 'SOFTWARE'],
      ['.NET Developer', 'SOFTWARE'],
      ['Android Software Engineer', 'MOBILE'],
      ['Software Engineer, Android Platform', 'MOBILE'],
      ['iOS Software Engineer', 'MOBILE'],
      ['Embedded Software Engineer', 'HARDWARE'],
      ['Staff Software Engineer - Embedded', 'HARDWARE'],
      ['Robotics Software Engineer', 'HARDWARE'],
      ['Software Engineer in Test', 'QA'],
      ['Cyber Incident Response Analyst', 'SECURITY'],
      ['Large Language Model Engineer', 'AI_ML'],
      ['MLOps Engineer', 'AI_ML'],
      ['Data Architect', 'DATA_ENGINEERING'],
      ['BI Engineer', 'DATA_ANALYTICS'],
      ['Content Designer', 'DESIGN'],
      ['Production Designer', 'DESIGN'],
      ['Developer Relations', 'MARKETING'],
      ['Technical Writer', 'MARKETING'],
      ['People & Culture Specialist', 'PEOPLE'],
      ['Tax Associate', 'FINANCE'],
      ['Demand Planner', 'SUPPLY_CHAIN'],
      ['Executive Assistant', 'OPERATIONS'],
      ['Deal Desk', 'OPERATIONS'],
      ['Product Support Specialist', 'CUSTOMER_SUCCESS'],
      ['Mechanical Design Engineer', 'INDUSTRIAL'],
      ['Instructional Design Specialist', 'EDUCATION'],
    ];
    for (const [title, category] of cases) expect(classifyJobRole(title)?.id).toBe(category);
  });

  it('uses the ATS team before its broader department for ambiguous postings', () => {
    const title = 'Product Engineer';
    expect(classifyJobRole(title)).toBeUndefined();
    expect(
      jobClassificationData({ title, metadata: { team: 'Engineering', department: 'Product' } }).roleCategory,
    ).toBe('SOFTWARE');
    expect(
      jobClassificationData({ title: 'Solutions Engineer', metadata: { department: 'Sales' } }).roleCategory,
    ).toBe('SALES');
    expect(
      jobClassificationData({ title: 'Sales Intern', metadata: { team: 'Engineering' } }).roleCategory,
    ).toBe('SALES');
    expect(
      jobClassificationData({ title: 'Head of Something New', metadata: { department: 'Pod 3' } })
        .roleCategory,
    ).toBeNull();
  });

  it('matches title variants and intervening words without expanding Product Manager to a time abbreviation', () => {
    const cases = [
      ['Frontend Developer', 'Front-End Engineer', true],
      ['SWE Intern', 'Software Engineer Intern', true],
      ['User Experience Researcher', 'UX Researcher', true],
      ['SDR', 'Sales Development Representative', true],
      ['Cybersecurity Analyst', 'Cyber Security Analyst', true],
      ['Backend Engineer', 'Backend Node.js Engineer', true],
      ['Product Manager', 'Support Specialist (9 AM to 5 PM)', false],
      ['Sales Development Representative', 'Senior SDR', true],
      ['Java Developer', 'Java Software Developer', true],
      ['Full-Stack Developer', 'Full Stack Engineer', true],
      ['PM Intern', 'Product Management Intern', true],
      ['Backend Engineer Intern', 'Senior Backend Engineer', false],
      ['Backend Engineer', 'Frontend Software Engineer', false],
    ] as const;
    for (const [query, title, expected] of cases) {
      expect(
        matchesRoleTitle(normalizeJobTitle(title), getRoleSearchVariants(query), getRoleSearchTerms(query)),
      ).toBe(expected);
    }
  });

  it('keeps role and employment filters independent and resolves previously saved category IDs', async () => {
    const sources = new JobSourcesService();
    jest
      .spyOn(sources, 'fetchPublicBoard')
      .mockResolvedValue([
        posting('Senior Back-End Engineer', '1', { employmentType: 'Full-time' }),
        posting('Software Engineer Apprentice', '2'),
        posting('Graduate Software Engineer Trainee', '3', { employmentType: 'Full-time' }),
        posting('Sales Intern', '4', { description: 'Collaborate with the backend team' }),
      ]);
    const input = { platform: 'GREENHOUSE', boardTokens: ['example'], categories: ['SWE_INTERN'] };
    const all = await sources.syncBulkWithoutLink(input);
    expect(all.jobs.map(({ title }) => title)).toEqual([
      'Senior Back-End Engineer',
      'Software Engineer Apprentice',
      'Graduate Software Engineer Trainee',
    ]);
    expect(all.jobs.every(({ syncGroup }) => syncGroup === 'Software Engineering')).toBe(true);
    await expect(
      sources.syncBulkWithoutLink({ ...input, employmentType: 'INTERNSHIP' }),
    ).resolves.toMatchObject({
      matchedCount: 1,
      jobs: [expect.objectContaining({ title: 'Software Engineer Apprentice' })],
    });
    await expect(sources.syncBulkWithoutLink({ ...input, categories: ['UNKNOWN_CATEGORY'] })).rejects.toThrow(
      'Unknown job category',
    );
  });

  it('scans later sources and gives them room even when the result limit is small', async () => {
    const sources = new JobSourcesService();
    const tokens = Array.from({ length: 10 }, (_, index) => String(index));
    const fetchBoard = jest
      .spyOn(sources, 'fetchPublicBoard')
      .mockImplementation(async (_, token) => [
        posting(token === '9' ? 'Financial Analyst' : 'Backend Engineer', token),
      ]);
    const result = await sources.syncBulkWithoutLink({
      platform: 'GREENHOUSE',
      boardTokens: tokens,
      maxJobs: 2,
    });
    expect(fetchBoard).toHaveBeenCalledTimes(10);
    expect(result).toMatchObject({
      boardsScanned: 10,
      boardsSucceeded: 10,
      totalMatched: 10,
      matchedCount: 2,
    });
    expect(result.jobs.map(({ title }) => title)).toEqual(['Backend Engineer', 'Financial Analyst']);
    expect(result.roleBreakdown).toContainEqual({
      id: 'SOFTWARE',
      label: 'Software Engineering',
      matched: 9,
      included: 1,
    });
  });

  it('reports a failed source alongside the sources that supplied jobs', async () => {
    const sources = new JobSourcesService();
    jest
      .spyOn(sources, 'fetchPublicBoard')
      .mockRejectedValueOnce(new Error('Provider unavailable'))
      .mockResolvedValueOnce([posting('DevOps Engineer', '2')]);
    const result = await sources.syncBulkWithoutLink({
      platform: 'GREENHOUSE',
      boardTokens: ['first', 'second'],
    });
    expect(result).toMatchObject({ boardsScanned: 2, boardsSucceeded: 1, fetchedTotal: 1 });
    expect(result.boardBreakdown).toMatchObject([
      { token: 'first', succeeded: false, matched: 0 },
      { token: 'second', succeeded: true, matched: 1 },
    ]);
  });

  it('imports public board openings beyond the previous 50-job cutoff', async () => {
    const sources = new JobSourcesService();
    const jobs = Array.from({ length: 52 }, (_, index) => posting('Product Owner', String(index)));
    jest.spyOn(sources, 'fetchPublicBoard').mockResolvedValue(jobs);
    const service = new JobsService({} as ConstructorParameters<typeof JobsService>[0], sources);
    const upsert = jest
      .spyOn(service, 'upsertNormalizedJob')
      .mockResolvedValue({} as Awaited<ReturnType<JobsService['upsertNormalizedJob']>>);
    await expect(service.syncBoard('GREENHOUSE', 'example')).resolves.toMatchObject({ syncedCount: 52 });
    expect(upsert).toHaveBeenLastCalledWith(jobs[51]);
  });

  it('keeps distinct locations and requisitions while collapsing tracking links', async () => {
    const sources = new JobSourcesService();
    const jobs = [
      posting('Backend Engineer', '1', { location: 'Delhi' }),
      posting('Backend Engineer', '1?utm_source=listing', { location: 'Delhi' }),
      posting('Backend Engineer', '2', { location: 'Bengaluru' }),
      posting('Backend Engineer', '3', { location: 'Delhi' }),
    ];
    jest.spyOn(sources, 'fetchPublicBoard').mockResolvedValue(jobs);
    const result = await sources.syncBulkWithoutLink({ platform: 'GREENHOUSE', boardTokens: ['example'] });
    expect(result.matchedCount).toBe(3);
    expect(result.inBatchDuplicatesRemoved).toBe(1);

    const service = Object.create(JobsService.prototype) as JobsService;
    const upsert = jest
      .spyOn(service, 'upsertNormalizedJobWithStatus')
      .mockImplementation(
        async () =>
          ({ inserted: true, duplicateSkipped: false }) as Awaited<
            ReturnType<JobsService['upsertNormalizedJobWithStatus']>
          >,
      );
    await expect(service.saveScrapedJobs(jobs)).resolves.toMatchObject({
      syncedCount: 3,
      duplicateSkippedCount: 1,
    });
    expect(upsert).toHaveBeenCalledTimes(3);
  });

  it('uses ATS workplace metadata to distinguish remote roles from hybrid roles', async () => {
    const sources = new JobSourcesService();
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({
        jobs: [
          {
            title: 'Backend Engineer',
            jobUrl: 'https://jobs.example.com/remote',
            location: 'Europe',
            isRemote: true,
            workplaceType: 'Remote',
          },
          {
            title: 'Backend Engineer',
            jobUrl: 'https://jobs.example.com/hybrid',
            location: 'Europe',
            isRemote: true,
            workplaceType: 'Hybrid',
          },
        ],
      }),
    );
    const result = await sources.syncBulkWithoutLink({
      platform: 'ASHBY',
      boardTokens: ['example'],
      remoteOnly: true,
    });
    expect(result).toMatchObject({
      fetchedTotal: 2,
      matchedCount: 1,
      jobs: [expect.objectContaining({ workMode: 'Remote' })],
    });
  });

  it('finds Ashby jobs by secondary location and classifies them from their ATS team', async () => {
    const sources = new JobSourcesService();
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      Response.json({
        jobs: [
          {
            title: 'Product Engineer',
            jobUrl: 'https://jobs.example.com/secondary',
            location: 'New York',
            secondaryLocations: [
              { location: 'Bengaluru' },
              { location: 'New York' },
              { address: { addressLocality: 'Chennai', addressCountry: 'India' } },
            ],
            team: 'Engineering',
            department: 'Product',
            employmentType: 'FullTime',
          },
        ],
      }),
    );
    const result = await sources.syncBulkWithoutLink({
      platform: 'ASHBY',
      boardTokens: ['example'],
      location: 'Bengaluru',
      categories: ['SOFTWARE'],
    });
    expect(result).toMatchObject({
      matchedCount: 1,
      jobs: [
        expect.objectContaining({ location: 'New York · Bengaluru · Chennai, India', syncGroup: 'Software Engineering' }),
      ],
      roleBreakdown: [expect.objectContaining({ id: 'SOFTWARE', matched: 1 })],
    });
  });

  it('does not infer a remote workplace from an occupational phrase or full-time from an unknown type', async () => {
    const sources = new JobSourcesService();
    const remote = posting('Remote Backend Engineer', 'remote');
    const fullTime = posting('Full-time Backend Engineer', 'full-time', { location: 'Dallas' });
    jest
      .spyOn(sources, 'fetchPublicBoard')
      .mockResolvedValue([
        posting('Remote Sensing Engineer', 'sensing', { location: 'Dallas' }),
        posting('Frontend Engineer', 'onsite', { location: 'Non-remote, Dallas' }),
        posting('Backend Engineer (Remote)', 'hybrid', { workMode: 'Hybrid' }),
        remote,
        fullTime,
      ]);
    const options = { platform: 'GREENHOUSE', boardTokens: ['example'] };
    await expect(sources.syncBulkWithoutLink({ ...options, remoteOnly: true })).resolves.toMatchObject({
      jobs: [expect.objectContaining({ applicationUrl: remote.applicationUrl, workMode: 'Remote' })],
    });
    await expect(
      sources.syncBulkWithoutLink({ ...options, employmentType: 'FULL_TIME' }),
    ).resolves.toMatchObject({
      jobs: [
        expect.objectContaining({ applicationUrl: fullTime.applicationUrl, employmentType: 'Full-time' }),
      ],
    });
  });

  it('reaches SmartRecruiters roles on later pages', async () => {
    const sources = new JobSourcesService();
    const fetch = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        Response.json({
          totalFound: 101,
          content: Array.from({ length: 100 }, (_, id) => ({ id: String(id), name: 'Backend Engineer' })),
        }),
      )
      .mockResolvedValueOnce(
        Response.json({ totalFound: 101, content: [{ id: '100', name: 'Product Owner' }] }),
      );
    const result = await sources.syncBulkWithoutLink({
      platform: 'SMARTRECRUITERS',
      boardTokens: ['example'],
      categories: ['PRODUCT'],
    });
    expect(fetch.mock.calls[1][0]).toContain('offset=100');
    expect(result).toMatchObject({
      fetchedTotal: 101,
      matchedCount: 1,
      jobs: [expect.objectContaining({ title: 'Product Owner' })],
    });
  });

  it('passes the category from the board route and expands a specific title search before pagination', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const count = jest.fn().mockResolvedValue(0);
    const groupBy = jest.fn().mockResolvedValue([]);
    const service = Object.assign(Object.create(JobsService.prototype) as JobsService, {
      prisma: { job: { findMany, count, groupBy } },
    });
    const controller = new JobsController(service);
    await controller.board(
      'Frontend Developer',
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      '2',
      undefined,
      'SOFTWARE',
    );
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 24,
        where: {
          AND: expect.arrayContaining([
            { roleCategory: 'SOFTWARE' },
            { OR: expect.arrayContaining([{ searchTitle: { contains: ' front end engineer ' } }]) },
          ]),
        },
      }),
    );
  });
});
