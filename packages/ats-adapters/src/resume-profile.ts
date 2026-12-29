import type { CandidateProfileDto, ParsedResumeData } from '@applypilot/shared-types';

const keyOf = (value?: string | null) => (value ?? '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
const usable = (value?: string | null) => typeof value === 'string' && value.trim() && !/^(n\/?a|none|unknown|not provided|-)$/i.test(value.trim()) ? value.trim() : undefined;

/** Keep resume rows together. Profile data can complete a row only when there is one matching record. */
function mergeRows<T extends object>(
  resume: T[] | undefined,
  profile: T[] | undefined,
  same: (a: T, b: T) => boolean,
): T[] | undefined {
  if (!resume?.length) return profile;
  const remaining = new Set(profile ?? []);
  const rows = resume.map((row) => {
    const matches = [...remaining].filter((candidate) => same(row, candidate));
    if (matches.length !== 1) return row;
    const [match] = matches;
    remaining.delete(match);
    const provided = Object.fromEntries(Object.entries(row).filter(([, value]) =>
      typeof value === 'string' ? usable(value) !== undefined : value != null));
    return { ...match, ...provided };
  });
  return [...rows, ...remaining];
}

/** Use the selected resume for career facts and the profile for contact details and explicit preferences. */
export function profileForApplication(profile: CandidateProfileDto, resume?: Partial<ParsedResumeData> | null): CandidateProfileDto {
  if (!resume) return profile;
  const skills = new Map((profile.skills ?? []).map((skill) => [keyOf(skill.name), skill]));
  const resumeSkills = (resume.skills ?? []).filter((name) => typeof name === 'string' && usable(name));
  const mergedSkills = new Map(resumeSkills.map((name) => [keyOf(name), skills.get(keyOf(name)) ?? { name: name.trim() }]));
  for (const [key, skill] of skills) if (!mergedSkills.has(key)) mergedSkills.set(key, skill);
  const experienceYears = resume.experienceYears;
  return {
    ...profile,
    fullName: usable(profile.fullName) ?? usable(resume.fullName) ?? '',
    email: usable(profile.email) ?? usable(resume.email),
    phone: usable(profile.phone) ?? usable(resume.phone),
    location: usable(profile.location) ?? usable(resume.location),
    linkedinUrl: usable(profile.linkedinUrl) ?? usable(resume.linkedinUrl),
    githubUrl: usable(profile.githubUrl) ?? usable(resume.githubUrl),
    portfolioUrl: usable(profile.portfolioUrl) ?? usable(resume.portfolioUrl),
    currentDesignation: usable(resume.currentDesignation) ?? usable(profile.currentDesignation),
    experienceYears: typeof experienceYears === 'number' && Number.isFinite(experienceYears) && experienceYears >= 0 ? experienceYears : profile.experienceYears,
    skills: [...mergedSkills.values()],
    experiences: mergeRows(resume.experiences, profile.experiences, (a, b) =>
      !!keyOf(a.company) && keyOf(a.company) === keyOf(b.company) && keyOf(a.designation) === keyOf(b.designation) &&
      (!a.startDate || !b.startDate || a.startDate === b.startDate)),
    educations: mergeRows(resume.educations, profile.educations, (a, b) =>
      !!keyOf(a.institution) && keyOf(a.institution) === keyOf(b.institution) && keyOf(a.degree) === keyOf(b.degree)),
    projects: mergeRows(resume.projects, profile.projects, (a, b) => !!keyOf(a.title) && keyOf(a.title) === keyOf(b.title)),
  };
}
