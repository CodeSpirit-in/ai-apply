import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Injectable,
  Logger,
  Module,
  NotFoundException,
  Query,
  ServiceUnavailableException,
  Param,
  Patch,
  Post,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  ParseUUIDPipe,
} from '@nestjs/common';
import type { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Prisma } from '@prisma/client';
import { createHash } from 'crypto';
import * as path from 'path';
import {
  ALLOWED_RESUME_EXTENSIONS,
  ALLOWED_RESUME_MIME_TYPES,
  limitAdvice,
} from '@applypilot/config';
import { z } from 'zod';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { canUserAccessJob } from '../common/job-access';
import { loadUserPlan, startOfUtcDay } from '../common/plan-limits';
import { CurrentUser, type AuthenticatedUser } from '../common/current-user.decorator';
import { PrismaService } from '../prisma/prisma.module';
import { QueueService } from '../queue/queue.module';
import { LocalStorageService } from '../storage/storage.module';
import { AIModule, AIService } from '../ai/ai.module';
import { ResumeParserService, mergeAiResume } from './resume-parser.service';
import { buildResumeChecklist, generateSuggestions } from './resume-advisor';
import { careerProfile, normalizeResumeData } from './resume-data';
import { RESUME_TEMPLATES, type ResumeTemplate, bulletsOf, renderResumeDocx, renderResumePdf, resumeToText, toLatin } from './resume-render';
import { normalizeAtsDate, polishBullet, scoreAts } from './ats-score';
import { buildFactBank } from '../ai/quality/fact-bank';
import { checkGrounding } from '../ai/quality/grounding';
import { parseJsonLoose } from '../ai/quality/pipeline';
import { type TailorResult, tailorResume } from './resume-tailor';
import { UserCache } from './user-cache';
import type { ParsedResumeData, TailorQuotaDto } from '@applypilot/shared-types';

const MAX_DOCX_UNCOMPRESSED_BYTES = 25 * 1024 * 1024;
const MAX_DOCX_ENTRIES = 500;
const UUID_V4_OR_RFC_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function sanitizeDownloadFileName(raw: string, fallback = 'resume.pdf'): string {
  const base = path.basename(String(raw || '')).replace(/[\u0000-\u001f\u007f"\\/:*?<>|]/g, '_').trim();
  const clean = base.replace(/\s+/g, ' ').slice(0, 140);
  return clean || fallback;
}

function contentDispositionHeader(disposition: 'inline' | 'attachment', fileName: string): string {
  const safe = sanitizeDownloadFileName(fileName);
  const ascii = safe.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(safe);
  return `${disposition}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

/**
 * Inspects a DOCX ZIP central directory without decompressing entries to block zip bombs
 * and verify required OOXML parts ([Content_Types].xml and word/document.xml).
 */
function verifyDocxZipBuffer(buffer: Buffer): boolean {
  let eocdOffset = -1;
  const searchStart = Math.max(0, buffer.length - 65557);
  for (let i = buffer.length - 22; i >= searchStart; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) return false;
  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  if (totalEntries === 0 || totalEntries > MAX_DOCX_ENTRIES) return false;
  if (cdOffset >= buffer.length) return false;

  let offset = cdOffset;
  let totalUncompressed = 0;
  let hasContentTypes = false;
  let hasDocumentXml = false;

  for (let idx = 0; idx < totalEntries; idx += 1) {
    if (offset + 46 > buffer.length) return false;
    if (buffer.readUInt32LE(offset) !== 0x02014b50) return false;
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const nameLen = buffer.readUInt16LE(offset + 28);
    const extraLen = buffer.readUInt16LE(offset + 30);
    const commentLen = buffer.readUInt16LE(offset + 32);
    if (offset + 46 + nameLen > buffer.length) return false;
    const entryName = buffer.toString('utf8', offset + 46, offset + 46 + nameLen);
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_DOCX_UNCOMPRESSED_BYTES) return false;
    if (entryName === '[Content_Types].xml') hasContentTypes = true;
    if (entryName === 'word/document.xml') hasDocumentXml = true;
    offset += 46 + nameLen + extraLen + commentLen;
  }

  return hasContentTypes && hasDocumentXml;
}

const hashOf = (...parts: unknown[]): string => createHash('sha256').update(parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p ?? null))).join('\u0000')).digest('hex');
/** Without an explicit choice, only an identical request this soon after the last one counts as an accidental repeat. */
const TAILOR_REPEAT_MS = 15_000;
const TAILOR_CACHE_MS = 6 * 60 * 60_000;

const resumeSuggestionsBodySchema = z.object({
  jobId: z.string().uuid().optional(),
  /** false: only the instant rule-based part (checklist, ATS estimate), no model call. */
  ai: z.boolean().optional(),
});
const resumeTailorBodySchema = z.object({
  jobId: z.string().uuid(),
  template: z.enum(RESUME_TEMPLATES as unknown as [string, ...string[]]).optional(),
  /** true: always write a new version. false: return the saved version when nothing changed (not charged). */
  regenerate: z.boolean().optional(),
});
const resumeMetaBodySchema = z.object({
  isDefault: z.boolean().optional(),
  profileId: z.string().uuid().nullable().optional(),
  fileName: z.string().min(1).max(160).optional(),
});

@Injectable()
export class ResumesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: LocalStorageService,
    private readonly parser: ResumeParserService,
    private readonly queueService: QueueService,
    private readonly ai: AIService,
  ) {}

  private readonly logger = new Logger(ResumesService.name);
  // Every key starts with the user id, so nothing is ever shared between users.
  private readonly tailorCache = new UserCache<{ result: TailorResult; savedId: string | null; at: number }>(TAILOR_CACHE_MS, 200);
  private readonly parseCache = new UserCache<ParsedResumeData>(TAILOR_CACHE_MS, 100);
  private readonly suggestionCache = new UserCache<NonNullable<Awaited<ReturnType<typeof generateSuggestions>>>>(TAILOR_CACHE_MS, 200);
  private readonly tailorRuns = new Map<string, ReturnType<ResumesService['runTailor']>>();
  /** Last tailoring request per free-plan user: requests run one after another so the daily limit is always checked on saved data. */
  private readonly tailorQueue = new Map<string, Promise<unknown>>();

  async list(userId: string) {
    return this.prisma.resume.findMany({
      where: { userId },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async getById(userId: string, id: string) {
    const resume = await this.prisma.resume.findFirst({ where: { id, userId } });
    if (!resume) throw new NotFoundException('Resume not found');
    return resume;
  }

  async upload(
    userId: string,
    file: Express.Multer.File,
    options: { profileId?: string; isDefault?: boolean },
  ) {
    if (!file) throw new BadRequestException('Resume file is required');

    const ext = path.extname(file.originalname).toLowerCase();
    const allowedExt = (ALLOWED_RESUME_EXTENSIONS as readonly string[]).includes(ext);

    if (!allowedExt) {
      throw new BadRequestException('Only PDF and DOCX resume files are supported');
    }
    const safeOriginalName = sanitizeDownloadFileName(file.originalname, `resume${ext}`);
    if (
      file.mimetype &&
      file.mimetype !== 'application/octet-stream' &&
      !(ALLOWED_RESUME_MIME_TYPES as readonly string[]).includes(file.mimetype.toLowerCase())
    ) {
      throw new BadRequestException('Invalid MIME type. Only PDF and DOCX resume files are supported.');
    }

    // The name and MIME type come from the client and can lie: check the file's real signature too.
    const head = file.buffer?.subarray(0, 5).toString('latin1') ?? '';
    const isPdf = head.startsWith('%PDF-');
    const isZip = head.startsWith('PK\u0003\u0004'); // .docx is a zip container
    if ((ext === '.pdf' && !isPdf) || (ext === '.docx' && !isZip)) {
      throw new BadRequestException('The file content does not match its type. Upload a real PDF or DOCX.');
    }
    if (ext === '.docx' && !verifyDocxZipBuffer(file.buffer)) {
      throw new BadRequestException('Invalid or oversized DOCX archive. Upload a standard Word (.docx) resume.');
    }

    const maxBytes = Math.min(Number(process.env.MAX_RESUME_SIZE_MB || 10), 10) * 1024 * 1024;
    if (file.size > maxBytes) {
      throw new BadRequestException(`Resume exceeds maximum size of ${Math.min(Number(process.env.MAX_RESUME_SIZE_MB || 10), 10)}MB`);
    }

    if (options.profileId) {
      const profile = await this.prisma.candidateProfile.findFirst({
        where: { id: options.profileId, userId },
      });
      if (!profile) throw new BadRequestException('Invalid profileId');
    }

    const stored = await this.storage.save(file.buffer, safeOriginalName, `resumes/${userId}`);
    const fileType = ext === '.docx' ? 'docx' : 'pdf';

    const existingCount = await this.prisma.resume.count({ where: { userId } });
    const shouldBeDefault = options.isDefault ?? existingCount === 0;

    const resume = await this.prisma.$transaction(async (tx) => {
      if (shouldBeDefault) {
        await tx.resume.updateMany({
          where: { userId, isDefault: true },
          data: { isDefault: false },
        });
      }
      return tx.resume.create({
        data: {
          userId,
          profileId: options.profileId || null,
          fileName: safeOriginalName,
          storagePath: stored.storagePath,
          fileType,
          fileSize: stored.size,
          parseStatus: 'PENDING',
          isDefault: shouldBeDefault,
        },
      });
    });

    try {
      // Parsed here from the bytes we already have; the background parse is only needed when this one fails.
      return await this.parseResume(userId, resume.id, { resume, buffer: file.buffer });
    } catch (err) {
      await this.queueService.enqueueResumeParse(resume.id, userId).catch(() => undefined);
      throw err;
    }
  }

  private safeName(...parts: Array<string | null | undefined>): string {
    const base = toLatin(parts.filter(Boolean).join('-')).replace(/\.[a-z]+$/i, '').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    return `${base.slice(0, 80) || 'resume'}.pdf`;
  }

  private async saveDerived(
    userId: string,
    parent: { id: string; profileId: string | null },
    data: ParsedResumeData,
    meta: { kind: 'TAILORED' | 'GENERATED'; fileName: string; jobId?: string; template?: ResumeTemplate; maxPages?: number },
  ) {
    const pdf = renderResumePdf(data, { template: meta.template, maxPages: meta.maxPages, preferFewerPages: true });
    const [stored, earlier] = await Promise.all([
      this.storage.save(pdf, meta.fileName, `resumes/${userId}`),
      this.prisma.resume.count({ where: { userId, parentResumeId: parent.id, jobId: meta.jobId ?? null, kind: meta.kind } }),
    ]);
    const version = earlier + 1;
    return this.prisma.resume.create({
      data: {
        userId,
        profileId: parent.profileId,
        fileName: meta.fileName,
        storagePath: stored.storagePath,
        fileType: 'pdf',
        fileSize: stored.size,
        parsedText: resumeToText(data),
        parsedData: data as unknown as Prisma.InputJsonValue,
        parseStatus: 'COMPLETED',
        isDefault: false,
        kind: meta.kind,
        parentResumeId: parent.id,
        jobId: meta.jobId ?? null,
        version,
      },
    });
  }

  async getTailorQuota(userId: string, jobId?: string | null): Promise<TailorQuotaDto> {
    const cleanJobId = jobId?.trim() || null;
    const [{ planCode, hasOwnKey, limits }, todayTailored, jobTailorCount] = await Promise.all([
      loadUserPlan(this.prisma, userId),
      this.prisma.resume.findMany({
        where: {
          userId,
          kind: 'TAILORED',
          createdAt: { gte: startOfUtcDay() },
        },
        select: { id: true, jobId: true },
      }),
      cleanJobId
        ? this.prisma.resume.count({
            where: { userId, kind: 'TAILORED', jobId: cleanJobId },
          })
        : 0,
    ]);
    const dailyLimit = limits.tailoredResumesPerDay;
    const jobRegenerationsLimit = limits.regenerationsPerJob;
    const isUnlimited = dailyLimit === null && jobRegenerationsLimit === null;
    const todayJobKeys = new Set(todayTailored.map((r) => r.jobId ?? r.id));
    const usedToday = todayJobKeys.size;
    const remaining = dailyLimit === null ? null : Math.max(0, dailyLimit - usedToday);

    const jobRegenerationsUsed = Math.max(0, jobTailorCount - 1);
    const jobRegenerationsRemaining = jobRegenerationsLimit === null ? null : Math.max(0, jobRegenerationsLimit - jobRegenerationsUsed);
    const jobRegenLimitReached = jobRegenerationsLimit !== null && jobTailorCount >= 1 + jobRegenerationsLimit;
    const tailoredTodayForThisJob = Boolean(cleanJobId && todayJobKeys.has(cleanJobId));
    const dayHasRoom = dailyLimit === null || usedToday < dailyLimit;
    const canTailorForThisJob = !jobRegenLimitReached && (tailoredTodayForThisJob || dayHasRoom);

    return {
      planCode,
      hasCustomKey: hasOwnKey,
      isUnlimited,
      usedToday,
      dailyLimit,
      remaining,
      upgradeRequired: !isUnlimited && !canTailorForThisJob,
      jobId: cleanJobId,
      jobTailorCount,
      jobRegenerationsUsed,
      jobRegenerationsLimit,
      jobRegenerationsRemaining,
      canTailorForThisJob,
      jobRegenLimitReached,
    };
  }

  /**
   * Rewrite this resume for one job (facts stay fixed), render it to PDF and save it as a new resume version.
   * Limits: every saved version counts, exactly one per model run. The quota is checked before anything else, so the
   * cache can never be used to get past a limit, and a repeated identical request returns the saved version uncharged.
   */
  async tailor(userId: string, id: string, jobId: string, opts: { template?: ResumeTemplate; regenerate?: boolean } = {}) {
    const runKey = [userId, id, jobId, opts.template ?? '', String(opts.regenerate ?? '')].join(':');
    const current = this.tailorRuns.get(runKey);
    if (current) return current;
    const run = this.runTailor(userId, id, jobId, opts).finally(() => this.tailorRuns.delete(runKey));
    this.tailorRuns.set(runKey, run);
    return run;
  }

  private async runTailor(userId: string, id: string, jobId: string, opts: { template?: ResumeTemplate; regenerate?: boolean }) {
    // Independent reads start together; errors are still raised in the old order (limit, resume, job).
    const early = Promise.allSettled([this.getById(userId, id), this.findJob(jobId)]);
    const first = await this.getTailorQuota(userId, jobId);
    if (first.isUnlimited) return this.tailorOnce(userId, jobId, opts, first, early);
    const before = this.tailorQueue.get(userId);
    const turn = (async () => {
      if (!before) return this.tailorOnce(userId, jobId, opts, first, early);
      await before.catch(() => undefined);
      return this.tailorOnce(userId, jobId, opts, await this.getTailorQuota(userId, jobId), early);
    })();
    this.tailorQueue.set(userId, turn);
    try {
      return await turn;
    } finally {
      if (this.tailorQueue.get(userId) === turn) this.tailorQueue.delete(userId);
    }
  }

  private findJob(jobId: string) {
    return this.prisma.job.findUnique({
      where: { id: jobId },
      select: { title: true, companyName: true, description: true, approvalStatus: true, recruiterUserId: true, metadata: true },
    });
  }

  private async tailorOnce(
    userId: string,
    jobId: string,
    opts: { template?: ResumeTemplate; regenerate?: boolean },
    quota: TailorQuotaDto,
    early: Promise<[PromiseSettledResult<Awaited<ReturnType<ResumesService['getById']>>>, PromiseSettledResult<Awaited<ReturnType<ResumesService['findJob']>>>]>,
  ) {
    if (!quota.isUnlimited && !quota.canTailorForThisJob) {
      if (quota.jobRegenLimitReached) {
        throw new ForbiddenException({
          statusCode: 403,
          code: 'TAILOR_JOB_REGEN_LIMIT_REACHED',
          message: `You have used all ${quota.jobRegenerationsLimit} rewrites for this job. ${quota.planCode === 'MAX' || quota.planCode === 'PRO' ? limitAdvice(quota.planCode, quota.hasCustomKey) : 'Pro has no limit on rewrites.'}`,
          quota,
        });
      }
      throw new ForbiddenException({
        statusCode: 403,
        code: 'TAILOR_DAILY_LIMIT_REACHED',
        message: `Daily limit of ${quota.dailyLimit} tailored resume${quota.dailyLimit === 1 ? '' : 's'} reached. You can still use your normal resume or rewrite one from today. ${limitAdvice(quota.planCode, quota.hasCustomKey)}`,
        quota,
      });
    }
    const [gotResume, gotJob] = await early;
    if (gotResume.status === 'rejected') throw gotResume.reason;
    const resume = gotResume.value;
    const data = resume.parsedData as unknown as ParsedResumeData | null;
    if (!data?.experiences && !data?.projects) throw new BadRequestException('Parse this resume first (no structured data yet).');
    if (gotJob.status === 'rejected') throw gotJob.reason;
    const job = gotJob.value;
    if (!job || !canUserAccessJob(job, userId)) {
      throw new NotFoundException('Job not found');
    }
    const [provider, profile] = await Promise.all([this.ai.getProviderForUser(userId), this.ai.getProfileForUser(userId, resume.profileId)]);

    const cacheKey = hashOf(resume.id, data, job.title, job.companyName, job.description, careerProfile(profile), profile?.preferences?.writing?.voice ?? '', opts.template ?? 'classic');
    const hit = opts.regenerate ? undefined : this.tailorCache.get(userId, cacheKey);
    if (hit?.savedId && (opts.regenerate === false || Date.now() - hit.at < TAILOR_REPEAT_MS)) {
      const row = await this.prisma.resume.findFirst({ where: { id: hit.savedId, userId } });
      if (row) return this.tailorResponse(row, hit.result, quota, true);
    }
    // A finished rewrite that could not be saved is reused, so the retry does not wait for the model again.
    let result = hit && !hit.savedId ? hit.result : null;
    if (!result) {
      try {
        result = await tailorResume(
          provider,
          normalizeResumeData(data),
          { title: job.title, company: job.companyName, description: job.description },
          { profile, template: opts.template, regenerate: Boolean(opts.regenerate) || (quota.jobTailorCount ?? 0) > 0 },
        );
      } catch (err) {
        this.logger.warn(`tailor failed: ${err instanceof Error ? err.message : String(err)}`);
        throw new ServiceUnavailableException('AI is unavailable right now. Add or check an API key in Settings and try again.');
      }
      this.tailorCache.set(userId, cacheKey, { result, savedId: null, at: Date.now() });
    }
    const saved = await this.saveDerived(userId, resume, result.data, {
      kind: 'TAILORED',
      fileName: this.safeName(data.fullName, job.companyName, job.title),
      jobId,
      template: opts.template,
      maxPages: 2,
    });
    this.tailorCache.set(userId, cacheKey, { result, savedId: saved.id, at: Date.now() });
    return this.tailorResponse(saved, result, await this.getTailorQuota(userId, jobId), false);
  }

  private tailorResponse(resume: Awaited<ReturnType<ResumesService['getById']>>, result: TailorResult, quota: TailorQuotaDto, cached: boolean) {
    return {
      resume,
      changes: result.changes,
      rejected: result.rejected,
      provider: result.provider,
      model: result.model,
      ats: result.ats ? { before: result.ats.before.score, after: result.ats.after.score, report: result.ats.after } : undefined,
      /** Keywords this job asks for that neither the resume nor the profile supports. Shown, never added. */
      missingKeywords: result.ats ? [...result.ats.after.keywords.mustHaveMissing, ...result.ats.after.keywords.niceMissing] : [],
      cached,
      quota,
    };
  }

  /** ATS-style estimate for a resume, optionally against one job. No AI call: deterministic and explained. */
  async atsScore(userId: string, id: string, jobId?: string) {
    const [resume, job] = await this.resumeAndJob(userId, id, jobId);
    const data = resume.parsedData as unknown as ParsedResumeData | null;
    if (!data) throw new BadRequestException('Parse this resume first (no structured data yet).');
    return scoreAts(normalizeResumeData(data), job?.description, job?.title, resume.parsedText);
  }

  /** Run the full ATS checker against any pasted job description + optional target title (no saved job needed). */
  async atsCheck(userId: string, id: string, input: { jobId?: string; jobDescription?: string; targetTitle?: string }) {
    const [resume, job] = await this.resumeAndJob(userId, id, input.jobId);
    const data = resume.parsedData as unknown as ParsedResumeData | null;
    if (!data) throw new BadRequestException('Parse this resume first (no structured data yet).');
    const jd = input.jobDescription?.trim() || job?.description || undefined;
    const title = input.targetTitle?.trim() || job?.title || undefined;
    return scoreAts(normalizeResumeData(data), jd, title, resume.parsedText);
  }

  /**
   * One-click ATS auto-fix: standardizes mixed dates and rewrites flagged weak bullets truthfully
   * (deterministic polish first, optional AI tightening strictly checked via `checkGrounding`).
   * Only persists changes to `parsedData` / `parsedText` when `apply === true`.
   */
  async autoFixAts(
    userId: string,
    id: string,
    input: { jobId?: string; jobDescription?: string; targetTitle?: string; apply?: boolean },
  ) {
    const [resume, job] = await this.resumeAndJob(userId, id, input.jobId);
    const raw = resume.parsedData as unknown as ParsedResumeData | null;
    if (!raw) throw new BadRequestException('Parse this resume first (no structured data yet).');
    const original = normalizeResumeData(raw);
    const jd = input.jobDescription?.trim() || job?.description || undefined;
    const title = input.targetTitle?.trim() || job?.title || undefined;
    const beforeReport = scoreAts(original, jd, title, resume.parsedText);

    const updated: ParsedResumeData = JSON.parse(JSON.stringify(original));
    const changes: Array<{ section: string; label: string; before: string; after: string }> = [];
    const flaggedSet = new Set(beforeReport.weakBullets.map((b) => b.text.slice(0, 100).toLowerCase()));

    // 1. Standardize mixed experience dates
    for (const exp of updated.experiences ?? []) {
      const s2 = normalizeAtsDate(exp.startDate);
      const e2 = normalizeAtsDate(exp.endDate);
      if (s2 && exp.startDate && s2 !== exp.startDate) {
        changes.push({ section: 'Experience', label: `${exp.designation} (start date)`, before: exp.startDate, after: s2 });
        exp.startDate = s2;
      }
      if (e2 && exp.endDate && e2 !== exp.endDate) {
        changes.push({ section: 'Experience', label: `${exp.designation} (end date)`, before: exp.endDate, after: e2 });
        exp.endDate = e2;
      }
    }

    // 2. Deterministic polish for flagged bullets (and weak openers)
    const aiTargets: Array<{ key: string; section: 'Experience' | 'Projects'; label: string; index: number; bulletIdx: number; text: string }> = [];
    const collectPolish = (list: Array<{ description?: string | null; designation?: string; company?: string; title?: string }>, section: 'Experience' | 'Projects') => {
      list.forEach((item, index) => {
        const bullets = bulletsOf(item.description);
        if (!bullets.length) return;
        const label = section === 'Experience' ? [item.designation, item.company].filter(Boolean).join(', ') || 'Role' : item.title || 'Project';
        let changedAny = false;
        const nextBullets = bullets.map((b, bulletIdx) => {
          const isFlagged = flaggedSet.has(b.slice(0, 100).toLowerCase());
          const polished = polishBullet(b);
          if (isFlagged || polished !== b) {
            if (polished !== b && polished.length >= 12) {
              changedAny = true;
              changes.push({ section, label, before: b, after: polished });
            }
            if (isFlagged) aiTargets.push({ key: `${section[0]}${index}_${bulletIdx}`, section, label, index, bulletIdx, text: polished || b });
            return polished.length >= 12 ? polished : b;
          }
          return b;
        });
        if (changedAny) item.description = nextBullets.join('\n');
      });
    };
    collectPolish(updated.experiences ?? [], 'Experience');
    collectPolish(updated.projects ?? [], 'Projects');

    // 3. Optional AI sharpening (strictly grounded — zero invented facts or numbers)
    let aiUsed = false;
    if (aiTargets.length > 0) {
      const provider = await this.ai.getProviderForUser(userId);
      if (provider.isConfigured() && provider.providerName !== 'mock') {
        const bank = buildFactBank({ resumeData: original, resumeText: resume.parsedText });
        try {
          const res = await provider.generateJson({
            system: 'You tighten resume bullets to pass ATS checks. NEVER invent numbers, employers, tools, or outcomes. Return JSON {"bullets": {"<key>": "<tight bullet>"}}.',
            prompt: [
              'Rewrite each bullet to start with a strong past-tense action verb, remove first-person pronouns (I/my/we), and stay under 28 words. Keep every real number and tech name unchanged.',
              `Bullets: ${JSON.stringify(aiTargets.slice(0, 12).map((t) => ({ key: t.key, text: t.text })))}`,
            ].join('\n'),
            maxTokens: 1200,
            temperature: 0.1,
            timeoutMs: 15000,
          });
          const parsed = parseJsonLoose<{ bullets?: Record<string, unknown> }>(res.data);
          const map = parsed?.bullets ?? {};
          for (const t of aiTargets.slice(0, 12)) {
            const cand = typeof map[t.key] === 'string' ? (map[t.key] as string).replace(/^[-*•]\s*/, '').trim() : '';
            if (!cand || cand === t.text || cand.length < 15 || cand.length > 260) continue;
            const g = checkGrounding(cand, bank, { contextText: t.text });
            if (!g.ok) continue;
            const targetList = t.section === 'Experience' ? updated.experiences : updated.projects;
            if (!targetList || !targetList[t.index]) continue;
            const arr = bulletsOf(targetList[t.index].description);
            if (arr[t.bulletIdx] != null) {
              const prev = arr[t.bulletIdx];
              arr[t.bulletIdx] = cand;
              targetList[t.index].description = arr.join('\n');
              const existingIdx = changes.findIndex((c) => c.section === t.section && c.label === t.label && c.after === prev);
              if (existingIdx >= 0) changes[existingIdx].after = cand;
              else changes.push({ section: t.section, label: t.label, before: prev, after: cand });
              aiUsed = true;
            }
          }
        } catch {
          // Keep deterministic polish results when AI is unavailable.
        }
      }
    }

    const afterReport = scoreAts(updated, jd, title, resume.parsedText);
    let applied = false;
    if (input.apply && changes.length > 0) {
      await this.prisma.resume.update({
        where: { id: resume.id },
        data: {
          parsedData: updated as unknown as Prisma.InputJsonValue,
          parsedText: resumeToText(updated),
        },
      });
      applied = true;
    }

    return {
      changes,
      aiUsed,
      applied,
      ats: {
        before: beforeReport.score,
        after: afterReport.score,
        report: afterReport,
      },
    };
  }

  /** Loads both at once. A missing resume is reported before a missing or private job. */
  private async resumeAndJob(userId: string, id: string, jobId?: string) {
    const [resume, job] = await Promise.allSettled([this.getById(userId, id), jobId ? this.findJob(jobId) : null]);
    if (resume.status === 'rejected') throw resume.reason;
    if (job.status === 'rejected') throw job.reason;
    if (jobId && (!job.value || !canUserAccessJob(job.value, userId))) throw new NotFoundException('Job not found');
    return [resume.value, job.value] as const;
  }

  /** Re-render a resume's structured data as PDF or DOCX in one of the templates (no AI involved). */
  async exportResume(userId: string, id: string, opts: { format: 'pdf' | 'docx'; template?: ResumeTemplate; maxPages?: number }) {
    const resume = await this.getById(userId, id);
    const data = resume.parsedData as unknown as ParsedResumeData | null;
    if (!data) throw new BadRequestException('Parse this resume first (no structured data yet).');
    const full = normalizeResumeData(data);
    const base = this.safeName(data.fullName, 'resume').replace(/\.pdf$/, '');
    if (opts.format === 'docx') {
      return { buffer: await renderResumeDocx(full, { template: opts.template }), fileName: `${base}.docx`, mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
    }
    return { buffer: renderResumePdf(full, { template: opts.template, maxPages: opts.maxPages }), fileName: `${base}.pdf`, mime: 'application/pdf' };
  }

  /** Render a clean, ATS-friendly PDF from this resume's parsed data (no AI involved). */
  async generate(userId: string, id: string) {
    const resume = await this.getById(userId, id);
    const data = resume.parsedData as unknown as ParsedResumeData | null;
    if (!data) throw new BadRequestException('Parse this resume first (no structured data yet).');
    return this.saveDerived(userId, resume, normalizeResumeData(data), {
      kind: 'GENERATED',
      fileName: this.safeName(data.fullName, 'resume'),
    });
  }

  /** Resume audit (always) + AI suggestions (when a provider works). Optionally compared against a job's JD. */
  async suggest(userId: string, id: string, jobId?: string, opts: { ai?: boolean } = {}) {
    const [resume, job] = await this.resumeAndJob(userId, id, jobId);
    const raw = (resume.parsedData ?? null) as Partial<ParsedResumeData> | null;
    if (!raw) throw new BadRequestException('Parse this resume first (no structured data yet).');
    const data = normalizeResumeData(raw);
    const checklist = buildResumeChecklist(data, job?.description);
    const base = { resumeId: resume.id, jobId: jobId ?? null, checklist };
    if (opts.ai === false) return { ...base, suggestions: null, aiUsed: false, provider: null, model: null };

    const [provider, profile] = await Promise.all([this.ai.getProviderForUser(userId), this.ai.getProfileForUser(userId, resume.profileId)]);
    const cacheKey = hashOf(data, job?.title ?? '', job?.companyName ?? '', job?.description ?? '', careerProfile(profile));
    let ai = this.suggestionCache.get(userId, cacheKey) ?? null;
    if (!ai) {
      ai = await generateSuggestions(provider, data, checklist, job ? { title: job.title, company: job.companyName, description: job.description } : undefined, profile);
      if (ai) this.suggestionCache.set(userId, cacheKey, ai);
    }
    return { ...base, suggestions: ai?.suggestions ?? null, aiUsed: Boolean(ai), provider: ai?.provider ?? null, model: ai?.model ?? null };
  }

  async parseResume(userId: string, id: string, known?: { resume: Awaited<ReturnType<ResumesService['getById']>>; buffer: Buffer }) {
    const resume = known?.resume ?? (await this.getById(userId, id));
    await this.prisma.resume.update({
      where: { id: resume.id },
      data: { parseStatus: 'PROCESSING' },
    });

    try {
      const buffer = known?.buffer ?? (await this.storage.read(resume.storagePath));
      const parsedText = await this.parser.extractText(buffer, resume.fileType);
      const rules = this.parser.parseStructuredText(parsedText);
      // The LLM reads company / role / dates / descriptions far better than rules; its answer is verified against
      // the resume text and merged. Any failure (no key, rate limit, bad JSON) keeps the rule-based result.
      let parsedData = mergeAiResume(rules, null, parsedText);
      try {
        // The same text gives the same structure: a re-upload or re-parse of an unchanged file skips the model.
        const textKey = hashOf(parsedText);
        const seen = this.parseCache.get(userId, textKey);
        parsedData = seen ?? mergeAiResume(rules, await this.ai.parseResume(userId, parsedText), parsedText);
        if (!seen && parsedData.parsedBy === 'ai') this.parseCache.set(userId, textKey, parsedData);
      } catch (err) {
        this.logger.warn(`AI resume parsing failed, using rule-based parse: ${err instanceof Error ? err.message : String(err)}`);
      }

      return await this.prisma.resume.update({
        where: { id: resume.id },
        data: {
          parsedText,
          parsedData: parsedData as unknown as Prisma.InputJsonValue,
          parseStatus: 'COMPLETED',
        },
      });
    } catch (err) {
      await this.prisma.resume.update({
        where: { id: resume.id },
        data: { parseStatus: 'FAILED' },
      });
      throw err;
    }
  }

  async updateMeta(
    userId: string,
    id: string,
    dto: { isDefault?: boolean; profileId?: string | null; fileName?: string },
  ) {
    await this.getById(userId, id);

    if (dto.profileId) {
      const profile = await this.prisma.candidateProfile.findFirst({
        where: { id: dto.profileId, userId },
      });
      if (!profile) throw new BadRequestException('Invalid profileId');
    }

    const cleanFileName = dto.fileName ? sanitizeDownloadFileName(dto.fileName, 'resume.pdf') : undefined;

    return this.prisma.$transaction(async (tx) => {
      if (dto.isDefault) {
        await tx.resume.updateMany({
          where: { userId, isDefault: true, id: { not: id } },
          data: { isDefault: false },
        });
      }
      return tx.resume.update({
        where: { id },
        data: {
          ...(dto.isDefault !== undefined ? { isDefault: dto.isDefault } : {}),
          ...(dto.profileId !== undefined ? { profileId: dto.profileId } : {}),
          ...(cleanFileName ? { fileName: cleanFileName } : {}),
        },
      });
    });
  }

  async getFileBuffer(userId: string, id: string) {
    const resume = await this.getById(userId, id);
    const buffer = await this.storage.read(resume.storagePath);
    return { resume, buffer };
  }

  async remove(userId: string, id: string) {
    const resume = await this.getById(userId, id);
    await this.prisma.resume.delete({ where: { id: resume.id } });
    await this.storage.delete(resume.storagePath);
    return { deleted: true };
  }
}

@ApiTags('Resumes')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('resumes')
export class ResumesController {
  constructor(private readonly resumesService: ResumesService) {}

  @Post('upload')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024 },
    }),
  )
  upload(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { profileId?: string; isDefault?: string },
  ) {
    const profileId =
      body?.profileId && UUID_V4_OR_RFC_RE.test(body.profileId) ? body.profileId : undefined;
    return this.resumesService.upload(user.userId, file, {
      profileId,
      isDefault: body?.isDefault === 'true',
    });
  }

  @Get()
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.resumesService.list(user.userId);
  }

  @Get('tailor-quota')
  tailorQuota(
    @CurrentUser() user: AuthenticatedUser,
    @Query('jobId') jobId?: string,
  ) {
    const safeJobId = jobId && UUID_V4_OR_RFC_RE.test(jobId) ? jobId : undefined;
    return this.resumesService.getTailorQuota(user.userId, safeJobId);
  }

  @Get(':id/ats')
  ats(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Query('jobId') jobId?: string) {
    const safe = jobId && UUID_V4_OR_RFC_RE.test(jobId) ? jobId : undefined;
    return this.resumesService.atsScore(user.userId, id, safe);
  }

  @Post(':id/ats-check')
  atsCheck(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(
      new ZodValidationPipe(
        z.object({
          jobId: z.string().uuid().optional(),
          jobDescription: z.string().max(30000).optional(),
          targetTitle: z.string().max(200).optional(),
        }),
      ),
    )
    body: { jobId?: string; jobDescription?: string; targetTitle?: string },
  ) {
    return this.resumesService.atsCheck(user.userId, id, body);
  }

  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Post(':id/auto-fix')
  autoFix(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(
      new ZodValidationPipe(
        z.object({
          jobId: z.string().uuid().optional(),
          jobDescription: z.string().max(30000).optional(),
          targetTitle: z.string().max(200).optional(),
          apply: z.boolean().optional(),
        }),
      ),
    )
    body: { jobId?: string; jobDescription?: string; targetTitle?: string; apply?: boolean },
  ) {
    return this.resumesService.autoFixAts(user.userId, id, body);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Get(':id/export')
  async exportFile(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
    @Query('format') format?: string,
    @Query('template') template?: string,
    @Query('maxPages') maxPages?: string,
  ) {
    const tpl = RESUME_TEMPLATES.includes(template as ResumeTemplate) ? (template as ResumeTemplate) : undefined;
    const pages = Number(maxPages);
    const out = await this.resumesService.exportResume(user.userId, id, {
      format: format === 'docx' ? 'docx' : 'pdf',
      template: tpl,
      maxPages: pages === 1 || pages === 2 ? pages : undefined,
    });
    res.setHeader('Content-Type', out.mime);
    res.setHeader('Content-Disposition', contentDispositionHeader('attachment', out.fileName));
    res.send(out.buffer);
  }

  @Get(':id')
  getOne(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.resumesService.getById(user.userId, id);
  }

  @Get(':id/file')
  async downloadFile(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
    @Query('download') download?: string,
  ) {
    const { resume, buffer } = await this.resumesService.getFileBuffer(user.userId, id);
    const mime =
      resume.fileType === 'docx'
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : 'application/pdf';
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Disposition', contentDispositionHeader(download ? 'attachment' : 'inline', resume.fileName));
    res.send(buffer);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(resumeMetaBodySchema))
    body: { isDefault?: boolean; profileId?: string | null; fileName?: string },
  ) {
    return this.resumesService.updateMeta(user.userId, id, body);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.resumesService.remove(user.userId, id);
  }

  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Post(':id/suggestions')
  suggestions(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(resumeSuggestionsBodySchema)) body: { jobId?: string; ai?: boolean },
  ) {
    return this.resumesService.suggest(user.userId, id, body.jobId, { ai: body.ai });
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post(':id/tailor')
  tailor(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(resumeTailorBodySchema)) body: { jobId: string; template?: string; regenerate?: boolean },
  ) {
    const template = RESUME_TEMPLATES.includes(body.template as ResumeTemplate) ? (body.template as ResumeTemplate) : undefined;
    return this.resumesService.tailor(user.userId, id, body.jobId, { template, regenerate: body.regenerate });
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post(':id/generate')
  generate(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.resumesService.generate(user.userId, id);
  }

  @Post(':id/parse')
  parse(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.resumesService.parseResume(user.userId, id);
  }
}

@Module({
  imports: [AIModule],
  controllers: [ResumesController],
  providers: [ResumesService, ResumeParserService],
  exports: [ResumesService, ResumeParserService],
})
export class ResumesModule {}
