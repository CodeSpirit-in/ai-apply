import type { Prisma } from '@prisma/client';
import { type JobFilter, classifyJobLevel, classifyJobRole, normalizeJobTitle } from '@applypilot/config';

interface JobClassificationInput {
  title: string;
  description?: string | null;
  employmentType?: string | null;
  metadata?: unknown;
}

/** Derived columns used by matching and the board's employment and experience filters. */
export function jobLevelData(input: JobClassificationInput) {
  const info = classifyJobLevel(input);
  return {
    jobType: info.jobType,
    careerLevel: info.careerLevel,
    minExperience: info.minYears,
    maxExperience: info.maxYears,
    fresherFriendly: info.fresherFriendly,
  };
}

/** Includes the search and role columns when saving a posting. */
export function jobClassificationData(input: JobClassificationInput) {
  return {
    ...jobLevelData(input),
    searchTitle: normalizeJobTitle(input.title),
    roleCategory: classifyJobRole(input.title, input.metadata)?.id ?? null,
  };
}

/**
 * SQL form of `matchesJobFilter` (packages/config/src/job-level.ts). Keep the two in step.
 * Jobs saved before the level columns existed have a null jobType; they are treated as "unknown" until backfilled.
 */
export function buildJobFilterWhere(filter: JobFilter): Prisma.JobWhereInput[] {
  const conditions: Prisma.JobWhereInput[] = [];
  const types = filter.types ?? [];
  if (types.length) {
    conditions.push({
      OR: types.map((t): Prisma.JobWhereInput => {
        if (t === 'INTERNSHIP') return { jobType: 'INTERNSHIP' };
        if (t === 'FRESHER') return { fresherFriendly: true, OR: [{ jobType: null }, { jobType: { not: 'INTERNSHIP' } }] };
        return { OR: [{ jobType: null }, { jobType: { in: ['FULL_TIME', 'UNKNOWN'] } }] };
      }),
    });
  }
  const exp = filter.experience;
  if (exp != null && Number.isFinite(exp)) {
    conditions.push({ OR: [{ minExperience: null }, { minExperience: { lte: exp } }] });
    const askedForEntry = types.includes('FRESHER') || types.includes('INTERNSHIP');
    if (exp >= 3 && !askedForEntry) {
      conditions.push({ OR: [{ careerLevel: null }, { careerLevel: { notIn: ['INTERN', 'FRESHER'] } }] });
    }
  }
  return conditions;
}
