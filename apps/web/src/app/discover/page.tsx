'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BookmarkPlus,
  CheckCircle2,
  Compass,
  ExternalLink,
  Link2,
  ListPlus,
  Rocket,
  Search,
  X,
  Zap,
} from 'lucide-react';
import type { CandidateProfileDto, JobDto } from '@applypilot/shared-types';
import { AppGate } from '@/components/app-gate';
import { QueueResumeModal, type QueueTargetJob } from '@/components/queue-resume-modal';
import { StartupVcBoardsPanel } from '@/components/startup-vc-boards-panel';
import { Badge, Button, Card, Input, Skeleton, cn } from '@/components/ui';
import { JobFilterBar, JobLevelLabel } from '@/components/job-filter-bar';
import { JobRoleLabel, JobRoleSelect } from '@/components/job-role-select';
import { useAuth } from '@/components/providers';
import { apiFetch } from '@/lib/api';
import { safeHref } from '@/lib/safe-url';
import { appendJobFilter, useJobFilter } from '@/lib/job-filter';
import { useDebounced } from '@/lib/use-debounced';
import { getDiscovery, pingExtension } from '@/lib/extension-bridge';

type DiscoveryTab = 'jobs' | 'vc-boards';

export default function DiscoverJobsPage() {
  return (
    <AppGate>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <DiscoverJobsContent />
      </Suspense>
    </AppGate>
  );
}

function DiscoverJobsContent() {
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const { user } = useAuth();

  const initialTab: DiscoveryTab =
    searchParams.get('tab') === 'vc-boards' ? 'vc-boards' : 'jobs';
  const [activeTab, setActiveTab] = useState<DiscoveryTab>(initialTab);

  const [search, setSearch] = useState('');
  const searchTerm = useDebounced(search.trim());
  const [sourceFilter, setSourceFilter] = useState('');
  const [roleCategory, setRoleCategory] = useState('');
  const [importUrl, setImportUrl] = useState('');
  const [boardSource, setBoardSource] = useState<'GREENHOUSE' | 'LEVER' | 'ASHBY'>('GREENHOUSE');
  const [boardToken, setBoardToken] = useState('');
  const [feedback, setFeedback] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const [selectedJobs, setSelectedJobs] = useState<string[]>([]);
  const { filter: jobFilter } = useJobFilter();
  const [queuedIds, setQueuedIds] = useState<Record<string, boolean>>({});
  const [queuedVcUrls, setQueuedVcUrls] = useState<Record<string, boolean>>({});
  const [pendingVcUrl, setPendingVcUrl] = useState<string | null>(null);
  const [savedIds, setSavedIds] = useState<Record<string, boolean>>({});
  const [queueModalJobs, setQueueModalJobs] = useState<QueueTargetJob[]>([]);
  const [vcStats, setVcStats] = useState<{ count: number; running: boolean; connected: boolean | null }>({
    count: 0,
    running: false,
    connected: null,
  });

  const handleVcStatsChange = useCallback(
    (stats: { count: number; running: boolean; connected: boolean | null }) => {
      setVcStats((prev) =>
        prev.count === stats.count && prev.running === stats.running && prev.connected === stats.connected
          ? prev
          : stats,
      );
    },
    [],
  );

  useEffect(() => {
    let alive = true;
    void (async () => {
      const ping = await pingExtension();
      if (!alive) return;
      if (!ping.connected) {
        setVcStats((prev) => ({ ...prev, connected: false }));
        return;
      }
      try {
        const res = await getDiscovery();
        if (!alive) return;
        setVcStats({
          count: res.jobs.length,
          running: Boolean(res.status?.running),
          connected: true,
        });
      } catch {
        if (alive) setVcStats((prev) => ({ ...prev, connected: true }));
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const switchTab = (next: DiscoveryTab) => {
    setActiveTab(next);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (next === 'vc-boards') url.searchParams.set('tab', 'vc-boards');
      else url.searchParams.delete('tab');
      window.history.replaceState(null, '', url.toString());
    }
  };

  const { data, isLoading } = useQuery({
    queryKey: ['jobs', searchTerm, sourceFilter, roleCategory, jobFilter],
    placeholderData: keepPreviousData,
    staleTime: 20_000,
    queryFn: () => {
      const params = new URLSearchParams();
      if (searchTerm) params.set('q', searchTerm);
      if (sourceFilter) params.set('sourceType', sourceFilter);
      if (roleCategory) params.set('roleCategory', roleCategory);
      appendJobFilter(params, jobFilter);
      return apiFetch<{ items: Array<JobDto & { source?: { sourceType: string } }>; total: number }>(
        `/jobs?${params.toString()}`,
      );
    },
  });

  const { data: profiles = [] } = useQuery({
    queryKey: ['profiles'],
    queryFn: () => apiFetch<CandidateProfileDto[]>('/profiles'),
    staleTime: 60_000,
  });

  const profileYears =
    profiles.find((p) => p.isDefault)?.experienceYears ?? profiles[0]?.experienceYears ?? null;

  const importMutation = useMutation({
    mutationFn: () =>
      apiFetch<JobDto>('/jobs/import-url', {
        method: 'POST',
        body: JSON.stringify({ url: importUrl.trim() }),
      }),
    onSuccess: (job) => {
      setImportUrl('');
      setFeedback({
        tone: 'green',
        text: `Imported "${job.title}" at ${job.companyName}. Pick a resume to queue & apply.`,
      });
      setQueueModalJobs([{ id: job.id, title: job.title, companyName: job.companyName }]);
      void queryClient.invalidateQueries({ queryKey: ['jobs'] });
    },
    onError: (err) =>
      setFeedback({
        tone: 'red',
        text: err instanceof Error ? err.message : 'Failed to import URL',
      }),
  });

  const syncMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ syncedCount: number }>('/jobs/sync', {
        method: 'POST',
        body: JSON.stringify({ sourceType: boardSource, boardToken: boardToken.trim() }),
      }),
    onSuccess: (res) => {
      setBoardToken('');
      setFeedback({ tone: 'green', text: `Synced ${res.syncedCount} jobs from ${boardSource}.` });
      void queryClient.invalidateQueries({ queryKey: ['jobs'] });
    },
    onError: (err) =>
      setFeedback({
        tone: 'red',
        text: err instanceof Error ? err.message : 'Board sync failed',
      }),
  });

  const saveAppMutation = useMutation({
    mutationFn: async (jobId: string) => {
      const profile = profiles.find((p) => p.isDefault) ?? profiles[0];
      if (!profile) throw new Error('Create a Candidate Profile first');
      return apiFetch('/applications', {
        method: 'POST',
        body: JSON.stringify({ jobId, profileId: profile.id, status: 'SAVED' }),
      });
    },
    onSuccess: (_res, jobId) => {
      setSavedIds((prev) => ({ ...prev, [jobId]: true }));
      setFeedback({ tone: 'green', text: 'Job saved to Applications tracker.' });
      void queryClient.invalidateQueries({ queryKey: ['applications'] });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
    },
    onError: (err) =>
      setFeedback({
        tone: 'red',
        text: err instanceof Error ? err.message : 'Could not save application',
      }),
  });

  const hasFilters = Boolean(search.trim() || sourceFilter || roleCategory);
  const resetFilters = () => {
    setSearch('');
    setSourceFilter('');
    setRoleCategory('');
  };

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      {/* Unified Header + Segmented View Switcher */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="space-y-1">
            <h1 className="text-2xl font-bold tracking-tight">Discover Jobs &amp; VC Boards</h1>
            <p className="text-sm text-muted-foreground">
              Search indexed openings, import any job link, or scan startup &amp; VC portfolio boards right from your browser.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2.5 shrink-0">
            <div className="rounded-xl border border-border bg-background px-4 py-2.5 text-center">
              <p className="text-[11px] font-medium text-muted-foreground">Indexed Jobs</p>
              <p className="text-lg font-bold tabular-nums">{data?.total ?? 0}</p>
            </div>
            <div className="rounded-xl border border-border bg-background px-4 py-2.5 text-center">
              <p className="text-[11px] font-medium text-muted-foreground">VC Board Saved</p>
              <p className="text-lg font-bold tabular-nums text-primary">{vcStats.count}</p>
            </div>
          </div>
        </div>

        <div
          className="inline-flex w-full sm:w-auto rounded-lg border border-border bg-muted p-1"
          role="tablist"
          aria-label="Job discovery source"
          onKeyDown={(e) => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
            e.preventDefault();
            const next: DiscoveryTab =
              e.key === 'Home'
                ? 'jobs'
                : e.key === 'End'
                  ? 'vc-boards'
                  : activeTab === 'jobs'
                    ? 'vc-boards'
                    : 'jobs';
            switchTab(next);
            const tabs = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
            tabs[next === 'jobs' ? 0 : 1]?.focus();
          }}
        >
          <button
            type="button"
            role="tab"
            tabIndex={activeTab === 'jobs' ? 0 : -1}
            aria-selected={activeTab === 'jobs'}
            onClick={() => switchTab('jobs')}
            className={cn(
              'flex flex-1 sm:flex-none items-center justify-center gap-2 rounded-md px-4 py-2 text-xs font-semibold transition',
              activeTab === 'jobs'
                ? 'bg-card text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <Compass className="h-3.5 w-3.5" />
            <span>Indexed Jobs</span>
            <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold tabular-nums text-muted-foreground">
              {data?.total ?? 0}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            tabIndex={activeTab === 'vc-boards' ? 0 : -1}
            aria-selected={activeTab === 'vc-boards'}
            onClick={() => switchTab('vc-boards')}
            className={cn(
              'flex flex-1 sm:flex-none items-center justify-center gap-2 rounded-md px-4 py-2 text-xs font-semibold transition',
              activeTab === 'vc-boards'
                ? 'bg-card text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <Rocket className="h-3.5 w-3.5" />
            <span>Startup &amp; VC Boards</span>
            {vcStats.running ? (
              <span className="h-2 w-2 rounded-full bg-blue-500 animate-pulse" aria-label="Searching" />
            ) : (
              <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold tabular-nums text-muted-foreground">
                {vcStats.count}
              </span>
            )}
          </button>
        </div>
      </Card>

      {feedback && (
        <div
          role={feedback.tone === 'red' ? 'alert' : 'status'}
          className={cn(
            'flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-sm',
            feedback.tone === 'green'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300',
          )}
        >
          <span>{feedback.text}</span>
          <div className="flex items-center gap-3">
            {feedback.tone === 'green' && (
              <Link href="/auto-apply" className="text-xs font-semibold underline-offset-2 hover:underline">
                View Auto-Apply Queue →
              </Link>
            )}
            <button
              type="button"
              aria-label="Dismiss message"
              onClick={() => setFeedback(null)}
              className="rounded p-0.5 hover:bg-black/5 dark:hover:bg-white/10"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Tab 1: Indexed Jobs */}
      {activeTab === 'jobs' ? (
        <div className="space-y-4">
          {/* Import URL + Optional Admin ATS Sync */}
          <div className={user?.role === 'ADMIN' ? 'grid gap-4 lg:grid-cols-2' : 'grid gap-4'}>
            <Card className="p-4 space-y-2.5">
              <div className="flex items-center gap-2">
                <Link2 className="h-4 w-4 text-primary" />
                <h2 className="text-sm font-semibold">Import Job by URL</h2>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (importUrl.trim()) importMutation.mutate();
                }}
                className="flex gap-2"
              >
                <Input
                  value={importUrl}
                  onChange={(e) => setImportUrl(e.target.value)}
                  placeholder="https://boards.greenhouse.io/company/jobs/12345"
                />
                <Button type="submit" disabled={!importUrl.trim() || importMutation.isPending}>
                  {importMutation.isPending ? 'Importing…' : 'Import'}
                </Button>
              </form>
            </Card>

            {user?.role === 'ADMIN' && (
              <Card className="p-4 space-y-2.5">
                <h2 className="text-sm font-semibold">Sync Public ATS Board</h2>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (boardToken.trim()) syncMutation.mutate();
                  }}
                  className="flex flex-wrap gap-2 sm:flex-nowrap"
                >
                  <select
                    value={boardSource}
                    onChange={(e) => setBoardSource(e.target.value as 'GREENHOUSE' | 'LEVER' | 'ASHBY')}
                    className="h-10 rounded-lg border border-border bg-background px-3 text-sm"
                  >
                    <option value="GREENHOUSE">Greenhouse</option>
                    <option value="LEVER">Lever</option>
                    <option value="ASHBY">Ashby</option>
                  </select>
                  <Input
                    value={boardToken}
                    onChange={(e) => setBoardToken(e.target.value)}
                    placeholder="Board token (e.g. stripe, vercel)"
                  />
                  <Button type="submit" disabled={!boardToken.trim() || syncMutation.isPending}>
                    {syncMutation.isPending ? 'Syncing…' : 'Sync'}
                  </Button>
                </form>
              </Card>
            )}
          </div>

          {/* Search & Filter Card */}
          <Card className="p-4 space-y-3.5">
            <div className="grid gap-3 md:grid-cols-[minmax(14rem,1.8fr)_minmax(10rem,1fr)_minmax(10rem,1fr)_auto] md:items-center">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                <Input
                  className="pl-9"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search title, company, or keywords…"
                />
              </div>
              <select
                value={sourceFilter}
                onChange={(e) => setSourceFilter(e.target.value)}
                aria-label="Filter by source"
                className="h-10 rounded-lg border border-border bg-background px-3 text-sm"
              >
                <option value="">All Sources</option>
                <option value="GREENHOUSE">Greenhouse</option>
                <option value="LEVER">Lever</option>
                <option value="ASHBY">Ashby</option>
                <option value="WORKDAY">Workday</option>
                <option value="LINKEDIN">LinkedIn</option>
                <option value="MANUAL">Manual</option>
              </select>
              <JobRoleSelect value={roleCategory} onChange={setRoleCategory} />
              {hasFilters && (
                <Button size="sm" variant="ghost" onClick={resetFilters}>
                  <X className="h-3.5 w-3.5" /> Clear
                </Button>
              )}
            </div>

            <div className="border-t border-border pt-3">
              <JobFilterBar profileYears={profileYears} />
            </div>
          </Card>

          {/* Multi-select Bulk Queue Bar */}
          {selectedJobs.length > 0 && (
            <Card className="flex flex-wrap items-center justify-between gap-3 border-primary/40 bg-primary/5 p-3">
              <div className="flex items-center gap-2 text-sm">
                <Badge tone="blue">{selectedJobs.length} selected</Badge>
                <span className="text-xs text-muted-foreground">
                  Choose a customized or base resume and add all selected roles to your Auto-Apply Queue.
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="ghost" onClick={() => setSelectedJobs([])}>
                  Clear
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    const picked = (data?.items ?? [])
                      .filter((j) => selectedJobs.includes(j.id))
                      .map((j) => ({ id: j.id, title: j.title, companyName: j.companyName }));
                    if (picked.length > 0) setQueueModalJobs(picked);
                  }}
                >
                  <Zap className="h-3.5 w-3.5" />
                  Queue Selected ({selectedJobs.length})
                </Button>
              </div>
            </Card>
          )}

          {/* Jobs List */}
          {isLoading ? (
            <div className="grid gap-3">
              {[1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-28 w-full" />
              ))}
            </div>
          ) : !data?.items?.length ? (
            <Card className="p-10 text-center space-y-2">
              <Compass className="mx-auto h-7 w-7 text-muted-foreground" />
              <p className="text-sm font-semibold">No indexed jobs match your filters</p>
              <p className="text-xs text-muted-foreground">
                Try clearing filters, importing a URL, or scanning live Startup &amp; VC Boards.
              </p>
              <div className="flex justify-center gap-2 pt-2">
                {hasFilters && (
                  <Button size="sm" variant="outline" onClick={resetFilters}>
                    Reset Filters
                  </Button>
                )}
                <Button size="sm" onClick={() => switchTab('vc-boards')}>
                  <Rocket className="h-3.5 w-3.5" /> Open Startup &amp; VC Boards
                </Button>
              </div>
            </Card>
          ) : (
            <div className="grid gap-3">
              {data.items.map((job) => {
                const isSelected = selectedJobs.includes(job.id);
                const isQueued = Boolean(queuedIds[job.id]);
                const isSaved = Boolean(savedIds[job.id]);
                return (
                  <Card
                    key={job.id}
                    className={cn(
                      'p-5 flex flex-col gap-3 md:flex-row md:items-center md:justify-between transition',
                      isSelected ? 'border-primary/50 bg-primary/[0.02]' : 'hover:border-primary/35',
                    )}
                  >
                    <div className="space-y-1.5 max-w-3xl min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() =>
                            setSelectedJobs((prev) =>
                              prev.includes(job.id) ? prev.filter((id) => id !== job.id) : [...prev, job.id],
                            )
                          }
                          aria-label={`Select ${job.title} for Auto-Apply Queue`}
                          className="h-4 w-4 rounded border-border cursor-pointer"
                        />
                        <h3 className="font-semibold text-base leading-snug">{job.title}</h3>
                        <Badge tone="blue">{job.source?.sourceType ?? job.sourcePlatform}</Badge>
                        <JobRoleLabel category={job.roleCategory} />
                        {job.workMode && <Badge>{job.workMode}</Badge>}
                        <JobLevelLabel job={job} className="text-xs" />
                      </div>
                      <p className="text-sm text-muted-foreground">
                        {job.companyName}
                        {job.location ? ` • ${job.location}` : ''}
                      </p>
                      <p className="text-xs text-muted-foreground line-clamp-2">{job.description}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <Button
                        size="sm"
                        variant={isQueued ? 'outline' : 'secondary'}
                        onClick={() =>
                          setQueueModalJobs([{ id: job.id, title: job.title, companyName: job.companyName }])
                        }
                      >
                        {isQueued ? (
                          <>
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" /> Queued
                          </>
                        ) : (
                          <>
                            <ListPlus className="h-3.5 w-3.5" /> Queue
                          </>
                        )}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={saveAppMutation.isPending || isSaved}
                        onClick={() => saveAppMutation.mutate(job.id)}
                      >
                        {isSaved ? (
                          <>
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" /> Saved
                          </>
                        ) : (
                          <>
                            <BookmarkPlus className="h-3.5 w-3.5" /> Save
                          </>
                        )}
                      </Button>
                      <a href={safeHref(job.applicationUrl) ?? '#'} target="_blank" rel="noopener noreferrer">
                        <Button size="sm">
                          Open <ExternalLink className="h-3.5 w-3.5" />
                        </Button>
                      </a>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* Tab 2: Startup & VC Boards */
        <StartupVcBoardsPanel
          profileYears={profileYears}
          queuedUrls={queuedVcUrls}
          onStatsChange={handleVcStatsChange}
          onFeedback={(msg) => setFeedback(msg ? { tone: 'green', text: msg } : null)}
          onQueueJobs={(jobs, sourceUrl) => {
            setPendingVcUrl(sourceUrl ?? null);
            setQueueModalJobs(jobs);
          }}
        />
      )}

      <QueueResumeModal
        open={queueModalJobs.length > 0}
        jobs={queueModalJobs}
        onClose={() => {
          setPendingVcUrl(null);
          setQueueModalJobs([]);
        }}
        onSuccess={({ message }) => {
          setQueuedIds((prev) => {
            const next = { ...prev };
            for (const j of queueModalJobs) next[j.id] = true;
            return next;
          });
          if (pendingVcUrl) {
            setQueuedVcUrls((prev) => ({ ...prev, [pendingVcUrl]: true }));
            setPendingVcUrl(null);
          }
          setSelectedJobs([]);
          setFeedback({ tone: 'green', text: message });
        }}
      />
    </div>
  );
}
