export const JOB_ROLE_GROUPS = [
  'Engineering & IT',
  'Data & AI',
  'Product & Design',
  'Business & Operations',
  'Specialist Roles',
] as const;

export interface JobRoleCategory {
  id: string;
  label: string;
  group: (typeof JOB_ROLE_GROUPS)[number];
  keywords: readonly string[];
}

// Specific titles take precedence over broad families (e.g. Software Engineer, Infrastructure).
export const JOB_ROLE_CATEGORIES: readonly JobRoleCategory[] = [
  {
    id: 'MOBILE',
    label: 'Mobile Development',
    group: 'Engineering & IT',
    keywords: [
      'mobile',
      'mobile software engineering',
      'mobile software engineer',
      'mobile app developer',
      'android',
      'android developer',
      'ios',
      'ios developer',
      'react native',
      'flutter',
      'swift developer',
      'kotlin developer',
      'android software engineer',
      'android software engineering',
      'ios software engineer',
      'ios software engineering',
    ],
  },
  {
    id: 'SECURITY',
    label: 'Cybersecurity',
    group: 'Engineering & IT',
    keywords: [
      'cybersecurity',
      'cyber security',
      'information security',
      'application security',
      'cloud security',
      'security engineer',
      'security engineering',
      'security analyst',
      'security operations',
      'security architect',
      'soc analyst',
      'penetration tester',
      'appsec',
      'devsecops',
      'infosec',
      'cyber incident response',
      'security incident response',
      'threat intelligence',
      'detection engineer',
    ],
  },
  {
    id: 'INFRASTRUCTURE',
    label: 'DevOps, Cloud & SRE',
    group: 'Engineering & IT',
    keywords: [
      'devops',
      'dev ops',
      'sre',
      'site reliability',
      'cloud infrastructure',
      'cloud engineer',
      'cloud engineering',
      'cloud architect',
      'platform engineer',
      'platform engineering',
      'infrastructure',
      'systems engineer',
      'build engineer',
      'release engineer',
    ],
  },
  {
    id: 'QA',
    label: 'QA & Test Engineering',
    group: 'Engineering & IT',
    keywords: [
      'quality assurance',
      'qa',
      'sdet',
      'software development engineer in test',
      'software test',
      'software testing',
      'test engineer',
      'test engineering',
      'test automation',
      'automation tester',
      'software tester',
      'quality engineer',
      'software engineer in test',
      'software engineering in test',
      'software test engineer',
    ],
  },
  {
    id: 'HARDWARE',
    label: 'Hardware, Embedded & Robotics',
    group: 'Engineering & IT',
    keywords: [
      'embedded',
      'firmware',
      'bios',
      'hardware',
      'robotics',
      'semiconductor',
      'fpga',
      'vlsi',
      'asic',
      'mechatronics',
      'electronics engineer',
      'embedded software engineer',
      'embedded software engineering',
      'firmware software engineer',
      'robotics software engineer',
      'embedded systems engineer',
    ],
  },
  {
    id: 'IT_SUPPORT',
    label: 'IT & Technical Support',
    group: 'Engineering & IT',
    keywords: [
      'technical support',
      'it support',
      'help desk',
      'helpdesk',
      'service desk',
      'systems administrator',
      'system administrator',
      'network engineer',
      'network administrator',
      'desktop support',
      'it specialist',
      'it intern',
    ],
  },
  {
    id: 'AI_ML',
    label: 'AI & Machine Learning',
    group: 'Data & AI',
    keywords: [
      'ai',
      'ml',
      'artificial intelligence',
      'machine learning',
      'deep learning',
      'llm',
      'gen ai',
      'genai',
      'generative ai',
      'nlp',
      'natural language processing',
      'computer vision',
      'applied scientist',
      'applied science',
      'large language model',
      'large language models',
      'mlops',
      'ml ops',
      'aiml',
    ],
  },
  {
    id: 'DATA_SCIENCE',
    label: 'Data Science',
    group: 'Data & AI',
    keywords: [
      'data science',
      'data scientist',
      'decision scientist',
      'statistician',
      'statistical scientist',
      'quantitative researcher',
    ],
  },
  {
    id: 'DATA_ENGINEERING',
    label: 'Data Engineering',
    group: 'Data & AI',
    keywords: [
      'data engineer',
      'data engineering',
      'analytics engineer',
      'analytics engineering',
      'data platform',
      'data warehouse',
      'etl developer',
      'etl engineer',
      'database engineer',
      'database administrator',
      'data architect',
      'data architecture',
    ],
  },
  {
    id: 'PRODUCT_ANALYTICS',
    label: 'Product & Growth Analytics',
    group: 'Product & Design',
    keywords: [
      'product analyst',
      'product analytics',
      'product data analyst',
      'product insights',
      'growth analyst',
      'growth analytics',
      'user insights',
      'experimentation analyst',
    ],
  },
  {
    id: 'DESIGN',
    label: 'Design & UX',
    group: 'Product & Design',
    keywords: [
      'product design',
      'product designer',
      'ux',
      'ui designer',
      'ui design',
      'user experience',
      'interface designer',
      'interaction design',
      'interaction designer',
      'graphic designer',
      'graphic design',
      'visual designer',
      'design intern',
      'design researcher',
      'design engineer',
      'content designer',
      'production designer',
      'brand designer',
      'user researcher',
    ],
  },
  {
    id: 'PRODUCT',
    label: 'Product Management',
    group: 'Product & Design',
    keywords: [
      'product management',
      'product manager',
      'product owner',
      'product lead',
      'head of product',
      'product director',
      'director of product',
      'product intern',
      'apm',
      'pm intern',
      'technical product manager',
    ],
  },
  {
    id: 'DATA_ANALYTICS',
    label: 'Data Analytics & BI',
    group: 'Data & AI',
    keywords: [
      'data analyst',
      'data analytics',
      'business intelligence',
      'bi analyst',
      'bi developer',
      'reporting analyst',
      'business reporting',
      'analytics analyst',
      'analytics intern',
      'analytics manager',
      'sql analyst',
      'insights analyst',
      'bi engineer',
      'business intelligence engineer',
    ],
  },
  {
    id: 'SOFTWARE',
    label: 'Software Engineering',
    group: 'Engineering & IT',
    keywords: [
      'software engineer',
      'software engineering',
      'software developer',
      'software development',
      'programmer',
      'sde',
      'swe',
      'backend',
      'back end',
      'frontend',
      'front end',
      'full stack',
      'fullstack',
      'web developer',
      'web engineer',
      'application developer',
      'game developer',
      'software architect',
      'developer intern',
      'engineering manager',
      'java developer',
      'java engineer',
      'net developer',
      'net engineer',
      'python developer',
      'python engineer',
      'golang developer',
      'php developer',
      'ruby developer',
      'javascript developer',
      'typescript developer',
      'c sharp developer',
      'react developer',
      'angular developer',
      'node js developer',
    ],
  },
  {
    id: 'SALES',
    label: 'Sales & Business Development',
    group: 'Business & Operations',
    keywords: [
      'sales',
      'sdr',
      'bdr',
      'business development',
      'account executive',
      'account manager',
      'revenue operations',
      'partnership manager',
      'partnerships manager',
      'pre sales',
      'sales engineer',
      'presales engineer',
      'pre sales engineer',
    ],
  },
  {
    id: 'CUSTOMER_SUCCESS',
    label: 'Customer Success & Support',
    group: 'Business & Operations',
    keywords: [
      'customer success',
      'customer support',
      'customer service',
      'client success',
      'client service',
      'customer experience',
      'customer onboarding',
      'implementation specialist',
      'product support specialist',
      'product support engineer',
    ],
  },
  {
    id: 'MARKETING',
    label: 'Marketing, Content & Communications',
    group: 'Business & Operations',
    keywords: [
      'marketing',
      'seo',
      'sem',
      'copywriter',
      'content writer',
      'content strategist',
      'content editor',
      'social media',
      'public relations',
      'communications',
      'brand manager',
      'growth manager',
      'community manager',
      'developer relations',
      'technical writer',
      'technical writing',
    ],
  },
  {
    id: 'PEOPLE',
    label: 'HR, Recruiting & People',
    group: 'Business & Operations',
    keywords: [
      'human resources',
      'hr',
      'hrbp',
      'talent acquisition',
      'recruiter',
      'recruiting',
      'recruitment',
      'people operations',
      'people partner',
      'people intern',
      'total rewards',
      'learning and development',
      'people and culture',
      'people culture',
      'human resources generalist',
    ],
  },
  {
    id: 'FINANCE',
    label: 'Finance & Accounting',
    group: 'Business & Operations',
    keywords: [
      'finance',
      'financial',
      'accountant',
      'accounting',
      'bookkeeper',
      'auditor',
      'treasury',
      'investment analyst',
      'investment banking',
      'credit analyst',
      'corporate tax',
      'tax intern',
      'fpa',
      'fp a',
      'payroll',
      'tax associate',
      'tax analyst',
      'internal audit',
      'controller',
    ],
  },
  {
    id: 'LEGAL',
    label: 'Legal, Risk & Compliance',
    group: 'Business & Operations',
    keywords: [
      'legal',
      'lawyer',
      'attorney',
      'paralegal',
      'counsel',
      'compliance',
      'risk analyst',
      'risk manager',
      'regulatory affairs',
      'privacy officer',
    ],
  },
  {
    id: 'SUPPLY_CHAIN',
    label: 'Supply Chain & Logistics',
    group: 'Business & Operations',
    keywords: [
      'supply chain',
      'logistics',
      'procurement',
      'warehouse',
      'sourcing manager',
      'inventory',
      'fulfillment',
      'distribution manager',
      'demand planner',
      'supply planner',
      'demand planning',
      'supply planning',
    ],
  },
  {
    id: 'STRATEGY',
    label: 'Strategy, Consulting & Business Analysis',
    group: 'Business & Operations',
    keywords: [
      'business analyst',
      'business analysis',
      'consulting',
      'consultant',
      'strategy',
      'chief of staff',
      'founders office',
      'founder s office',
    ],
  },
  {
    id: 'OPERATIONS',
    label: 'Operations & Program Management',
    group: 'Business & Operations',
    keywords: [
      'operations',
      'project management',
      'project manager',
      'project coordinator',
      'program management',
      'programme management',
      'program manager',
      'programme manager',
      'pmo',
      'administrative assistant',
      'office manager',
      'deal desk',
      'executive assistant',
    ],
  },
  {
    id: 'HEALTH_SCIENCE',
    label: 'Healthcare & Life Sciences',
    group: 'Specialist Roles',
    keywords: [
      'nurse',
      'nursing',
      'physician',
      'pharmacist',
      'clinical',
      'healthcare',
      'medical',
      'biotech',
      'biologist',
      'chemist',
      'lab technician',
      'research associate',
      'research scientist',
    ],
  },
  {
    id: 'INDUSTRIAL',
    label: 'Mechanical, Civil & Manufacturing',
    group: 'Specialist Roles',
    keywords: [
      'mechanical engineer',
      'mechanical engineering',
      'civil engineer',
      'civil engineering',
      'electrical engineer',
      'electrical engineering',
      'chemical engineer',
      'industrial engineer',
      'manufacturing',
      'construction',
      'field engineer',
      'production engineer',
      'mechanical design engineer',
      'civil site engineer',
      'electrical design engineer',
      'manufacturing quality engineer',
      'manufacturing quality assurance',
    ],
  },
  {
    id: 'EDUCATION',
    label: 'Education & Training',
    group: 'Specialist Roles',
    keywords: [
      'teacher',
      'teaching',
      'educator',
      'lecturer',
      'instructor',
      'tutor',
      'instructional designer',
      'curriculum',
      'academic advisor',
      'instructional design specialist',
      'instructional design',
    ],
  },
];

const legacyCategories = new Map([
  ['SWE_INTERN', 'SOFTWARE'],
  ['AIML_INTERN', 'AI_ML'],
  ['MOBILE_APP_INTERN', 'MOBILE'],
  ['DATA_ANALYST_INTERN', 'DATA_ANALYTICS'],
  ['PRODUCT_ANALYST_INTERN', 'PRODUCT_ANALYTICS'],
  ['PRODUCT_INTERN', 'PRODUCT'],
]);
const categoryById = new Map(JOB_ROLE_CATEGORIES.map((role) => [role.id, role]));

export function resolveJobRoleCategory(id: string): JobRoleCategory | undefined {
  const key = id.trim().toUpperCase();
  return categoryById.get(legacyCategories.get(key) ?? key);
}

/** Padded so a SQL contains check can match whole words. Keep the migration's backfill in step. */
export function normalizeJobTitle(value: string): string {
  return ` ${value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()} `;
}

const rolePhrases = JOB_ROLE_CATEGORIES.flatMap((role) =>
  role.keywords.map((keyword) => ({
    role,
    phrase: normalizeJobTitle(keyword),
    words: keyword.split(' ').length,
  })),
).sort((a, b) => b.words - a.words);

/** Explicit technical domains can refine a generic Software Engineer title in either word order. */
export const JOB_SOFTWARE_SPECIALTIES: Readonly<Record<string, readonly string[]>> = {
  QA: ['qa', 'sdet'],
  SECURITY: ['appsec', 'infosec', 'devsecops'],
  MOBILE: ['android', 'ios', 'mobile'],
  HARDWARE: ['embedded', 'firmware', 'robotics'],
  AI_ML: ['ai', 'ml', 'mlops', 'llm'],
  INFRASTRUCTURE: ['devops', 'sre', 'infrastructure'],
};

const softwareSpecialties = Object.entries(JOB_SOFTWARE_SPECIALTIES).map(([id, names]) => ({
  role: categoryById.get(id),
  phrases: names.map(normalizeJobTitle),
}));

/** Structured ATS team and department names used when the title does not identify a role family. */
export const JOB_ROLE_TEAM_ALIASES: Readonly<Record<string, readonly string[]>> = {
  SOFTWARE: [
    'engineering',
    'software',
    'software engineering',
    'product engineering',
    'research and development',
  ],
  MOBILE: ['mobile', 'mobile engineering', 'mobile development', 'ios', 'android'],
  SECURITY: ['security', 'information security', 'cybersecurity', 'trust and security'],
  INFRASTRUCTURE: [
    'infrastructure',
    'platform infrastructure',
    'site reliability',
    'devops',
    'cloud infrastructure',
  ],
  QA: ['quality assurance', 'qa', 'test engineering', 'software quality'],
  HARDWARE: ['hardware', 'hardware engineering', 'embedded systems', 'firmware', 'robotics'],
  IT_SUPPORT: ['it', 'information technology', 'technical support', 'it support'],
  AI_ML: ['ai', 'applied ai', 'machine learning', 'ai research', 'ml engineering'],
  DATA_SCIENCE: ['data science', 'decision science', 'applied science'],
  DATA_ENGINEERING: ['data engineering', 'data platform'],
  DATA_ANALYTICS: ['analytics', 'data analytics', 'business intelligence'],
  PRODUCT_ANALYTICS: ['product analytics', 'growth analytics'],
  PRODUCT: ['product', 'product management'],
  DESIGN: ['design', 'product design', 'user experience', 'creative studio', 'creative'],
  SALES: [
    'sales',
    'sales engineering',
    'solutions engineering',
    'pre sales',
    'business development',
    'partnerships',
  ],
  CUSTOMER_SUCCESS: ['customer success', 'customer experience', 'customer support', 'client services'],
  MARKETING: ['marketing', 'communications', 'developer relations', 'brand'],
  PEOPLE: ['people', 'human resources', 'hr', 'talent acquisition', 'recruiting', 'people and culture'],
  FINANCE: ['finance', 'accounting', 'tax', 'treasury', 'strategic finance'],
  LEGAL: ['legal', 'compliance', 'risk'],
  SUPPLY_CHAIN: ['supply chain', 'logistics', 'procurement', 'distribution'],
  STRATEGY: ['strategy', 'business strategy', 'consulting'],
  OPERATIONS: ['operations', 'business operations', 'program management', 'administration'],
  HEALTH_SCIENCE: ['healthcare', 'clinical', 'clinical operations', 'life sciences'],
  INDUSTRIAL: [
    'manufacturing',
    'mechanical engineering',
    'civil engineering',
    'electrical engineering',
    'industrial engineering',
  ],
  EDUCATION: ['education', 'academic', 'curriculum', 'instructional design'],
};

const roleByTeam = new Map(
  Object.entries(JOB_ROLE_TEAM_ALIASES).flatMap(([id, names]) =>
    names.map((name) => [normalizeJobTitle(name), categoryById.get(id)] as const),
  ),
);

export function classifyJobRole(title: string, metadata?: unknown): JobRoleCategory | undefined {
  const normalized = normalizeJobTitle(title);
  const titleRole = rolePhrases.find(({ phrase }) => normalized.includes(phrase))?.role;
  if (titleRole?.id === 'SOFTWARE') {
    return (
      softwareSpecialties.find(({ phrases }) => phrases.some((phrase) => normalized.includes(phrase)))
        ?.role ?? titleRole
    );
  }
  if (titleRole || !metadata || typeof metadata !== 'object') return titleRole;
  const { team, department } = metadata as { team?: unknown; department?: unknown };
  for (const name of [team, department]) {
    if (typeof name !== 'string') continue;
    const role = roleByTeam.get(normalizeJobTitle(name));
    if (role) return role;
  }
  return undefined;
}

const searchSynonyms = [
  ['frontend', 'front end'],
  ['backend', 'back end'],
  ['full stack', 'fullstack'],
  [
    'software engineer',
    'software developer',
    'software development',
    'software engineering',
    'software development engineer',
    'swe',
    'sde',
  ],
  ['engineer', 'engineering', 'developer', 'development', 'dev'],
  ['machine learning', 'ml'],
  ['artificial intelligence', 'ai'],
  ['generative ai', 'gen ai', 'genai'],
  ['site reliability', 'sre', 'devops', 'dev ops'],
  ['sales development representative', 'sdr'],
  ['business development representative', 'bdr'],
  ['human resources', 'hr'],
  ['product manager', 'product management'],
  ['pm intern', 'pm internship', 'product manager intern', 'product management intern'],
  ['associate product manager', 'apm'],
  ['ux designer', 'user experience designer', 'product designer'],
  ['user experience', 'ux'],
  ['quality assurance', 'qa'],
  ['cybersecurity', 'cyber security'],
  ['software development engineer in test', 'sdet'],
  ['intern', 'internship'],
];
const searchForms = new Map(searchSynonyms.flatMap((forms) => forms.map((form) => [form, forms] as const)));
const synonymPattern = new RegExp(
  `\\b(?:${[...searchForms.keys()].sort((a, b) => b.length - a.length).join('|')})\\b`,
  'g',
);

/** Expands title phrases without turning a specific search into a whole category. */
export function getRoleSearchVariants(query: string): string[] {
  const normalized = normalizeJobTitle(query).trim();
  if (normalized.length < 2 || normalized.length > 150) return [];
  let variants = [''];
  let end = 0;
  for (const match of normalized.matchAll(synonymPattern)) {
    const unchanged = normalized.slice(end, match.index);
    const forms = searchForms.get(match[0]) ?? [match[0]];
    variants = variants.flatMap((variant) => forms.map((form) => variant + unchanged + form)).slice(0, 32);
    end = match.index + match[0].length;
  }
  return [
    ...new Set([
      normalizeJobTitle(normalized),
      ...variants.map((variant) => normalizeJobTitle(variant + normalized.slice(end))),
    ]),
  ];
}

/** For technical role queries, allow a modifier between the specialty and occupation. */
export function getRoleSearchTerms(query: string): string[][] {
  const match = normalizeJobTitle(query)
    .trim()
    .match(
      /^([a-z0-9]+(?: [a-z0-9]+){0,2}) (engineer|engineering|developer|dev|analyst|architect|designer|scientist|researcher|specialist|tester)(?: (intern|internship))?$/,
    );
  if (!match || match[1].length < 2) return [];
  return match.slice(1).filter(Boolean).map(getRoleSearchVariants);
}

export function matchesRoleTitle(normalizedTitle: string, phrases: string[], terms: string[][]): boolean {
  const hasAny = (variants: string[]) => variants.some((variant) => normalizedTitle.includes(variant));
  return hasAny(phrases) || (terms.length > 0 && terms.every(hasAny));
}
