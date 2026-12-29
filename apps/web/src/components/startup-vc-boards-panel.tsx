'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  ListPlus,
  Loader2,
  Plus,
  Rocket,
  Search,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type { JobDto } from '@applypilot/shared-types';
import { CHROME_WEB_STORE_URL, matchesJobFilter, type JobLevelInfo } from '@applypilot/config';
import type { QueueTargetJob } from '@/components/queue-resume-modal';
import { Badge, Button, Card, Input, cn } from '@/components/ui';
import { JobFilterBar, JobLevelLabel } from '@/components/job-filter-bar';
import { apiFetch } from '@/lib/api';
import { safeHref } from '@/lib/safe-url';
import { useJobFilter } from '@/lib/job-filter';
import {
  type DiscoveredJobDto,
  type DiscoveryPlatformInfo,
  type DiscoveryStatusDto,
  clearDiscovery,
  getDiscovery,
  getDiscoveryPlatforms,
  pingExtension,
  startDiscovery,
  stopDiscovery,
} from '@/lib/extension-bridge';

const CATEGORY_LABEL: Record<DiscoveryPlatformInfo['category'], string> = {
  startup: 'Startup job boards',
  'vc-board': 'VC portfolio boards',
  remote: 'Remote job boards',
  custom: 'Custom',
};

const STATE_TONE = {
  PENDING: 'neutral',
  RUNNING: 'blue',
  DONE: 'green',
  EMPTY: 'amber',
  NEEDS_LOGIN: 'amber',
  FAILED: 'red',
} as const;

interface StartupVcBoardsPanelProps {
  profileYears?: number | null;
  queuedUrls?: Record<string, boolean>;
  onQueueJobs: (jobs: QueueTargetJob[], sourceUrl?: string) => void;
  onFeedback: (msg: string | null) => void;
  onStatsChange?: (stats: { count: number; running: boolean; connected: boolean | null }) => void;
}

export function StartupVcBoardsPanel({
  profileYears,
  queuedUrls,
  onQueueJobs,
  onFeedback,
  onStatsChange,
}: StartupVcBoardsPanelProps) {
  const [connected, setConnected] = useState<boolean | null>(null);
  const [platforms, setPlatforms] = useState<DiscoveryPlatformInfo[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [location, setLocation] = useState('');
  const [customUrl, setCustomUrl] = useState('');
  const [customUrls, setCustomUrls] = useState<string[]>([]);
  const [status, setStatus] = useState<DiscoveryStatusDto | null>(null);
  const [jobs, setJobs] = useState<DiscoveredJobDto[]>([]);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [importingId, setImportingId] = useState<string | null>(null);
  const [showCustomInput, setShowCustomInput] = useState(false);
  const { filter: jobFilter } = useJobFilter();

  const refresh = useCallback(async () => {
    try {
      const res = await getDiscovery();
      setStatus(res.status);
      setJobs(res.jobs);
    } catch {
      // extension not reachable; connection banner explains it
    }
  }, []);

  useEffect(() => {
    onStatsChange?.({
      count: jobs.length,
      running: Boolean(status?.running),
      connected,
    });
  }, [jobs.length, status?.running, connected, onStatsChange]);

  useEffect(() => {
    let active = true;
    void (async () => {
      const ping = await pingExtension();
      if (!active) return;
      setConnected(ping.connected);
      if (!ping.connected) return;
      try {
        const list = await getDiscoveryPlatforms();
        if (active) setPlatforms(list);
      } catch {
        if (active) {
          setError('Reload the JobSpirit extension in chrome://extensions to use Startup & VC boards.');
        }
      }
      await refresh();
    })();
    return () => {
      active = false;
    };
  }, [refresh]);

  useEffect(() => {
    if (!status?.running) return;
    const t = window.setInterval(() => void refresh(), 1500);
    return () => window.clearInterval(t);
  }, [status?.running, refresh]);

  const grouped = useMemo(() => {
    const map = new Map<DiscoveryPlatformInfo['category'], DiscoveryPlatformInfo[]>();
    for (const p of platforms) {
      map.set(p.category, [...(map.get(p.category) ?? []), p]);
    }
    return [...map.entries()];
  }, [platforms]);

  const toggle = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  const toggleCategory = (items: DiscoveryPlatformInfo[]) => {
    const ids = items.map((i) => i.id);
    const allSelected = ids.every((id) => selected.includes(id));
    setSelected((prev) =>
      allSelected ? prev.filter((id) => !ids.includes(id)) : Array.from(new Set([...prev, ...ids])),
    );
  };

  const addCustom = () => {
    try {
      const u = new URL(customUrl.trim());
      if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error();
      setCustomUrls((c) => (c.includes(u.toString()) ? c : [...c, u.toString()].slice(0, 10)));
      setCustomUrl('');
      setError(null);
    } catch {
      setError('Enter a full job-board URL, e.g. https://jobs.example.com/jobs');
    }
  };

  const start = async () => {
    setError(null);
    onFeedback(null);
    try {
      setStatus(await startDiscovery({ query, location, platformIds: selected, customUrls, jobFilter }));
      void refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start search');
    }
  };

  const addToQueue = async (job: DiscoveredJobDto) => {
    setImportingId(job.id);
    setError(null);
    try {
      const imported = await apiFetch<JobDto>('/jobs/import-url', {
        method: 'POST',
        body: JSON.stringify({ url: job.url }),
      });
      onQueueJobs([{ id: imported.id, title: imported.title, companyName: imported.companyName }], job.url);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not import this listing');
    } finally {
      setImportingId(null);
    }
  };

  const levelOfJob = (j: DiscoveredJobDto): JobLevelInfo => ({
    jobType: (j.jobType as JobLevelInfo['jobType']) ?? 'UNKNOWN',
    careerLevel: (j.careerLevel as JobLevelInfo['careerLevel']) ?? 'UNKNOWN',
    minYears: j.minExperience ?? null,
    maxYears: j.maxExperience ?? null,
    fresherFriendly: Boolean(j.fresherFriendly),
  });

  const typeFiltered = jobs.filter((j) => matchesJobFilter(levelOfJob(j), jobFilter));
  const needle = filter.trim().toLowerCase();
  const visibleJobs = needle
    ? typeFiltered.filter((j) =>
        `${j.title} ${j.company} ${j.location} ${j.platformName}`.toLowerCase().includes(needle),
      )
    : typeFiltered;

  const selectedCount = selected.length + customUrls.length;
  const canSearch = Boolean(connected) && !status?.running && selectedCount > 0;

  return (
    <div className="space-y-4">
      {connected === false && (
        <Card className="flex flex-wrap items-center justify-between gap-3 border-amber-500/40 bg-amber-500/5 p-4 text-sm">
          <div className="space-y-0.5">
            <p className="font-medium text-foreground">Chrome extension not detected</p>
            <p className="text-xs text-muted-foreground">
              Startup &amp; VC boards open in your own browser (using your logins). Install or reload JobSpirit, then refresh.
            </p>
          </div>
          <a
            href={CHROME_WEB_STORE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-background px-3 text-xs font-semibold transition hover:bg-muted"
          >
            Install Extension <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </Card>
      )}

      {error && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-sm text-red-600 dark:text-red-400">
          <span>{error}</span>
          <button
            type="button"
            aria-label="Dismiss error"
            onClick={() => setError(null)}
            className="rounded p-0.5 hover:bg-red-500/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Board Scanner Card */}
      <Card className="p-5 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <Rocket className="h-4 w-4 text-primary" />
              Scan Startup &amp; VC Portfolio Boards
            </h2>
            <p className="text-xs text-muted-foreground">
              Results stay saved in this browser only until you explicitly click Add to Queue.
            </p>
          </div>
          {connected === true && (
            <Badge tone="green">
              <span className="mr-1.5 h-1.5 w-1.5 rounded-full bg-emerald-500" />
              Extension ready
            </Badge>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
            <Input
              className="pl-9"
              placeholder="Role or keyword (e.g. backend engineer)"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <Input
            placeholder="Location (optional, e.g. Remote, Bengaluru)"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
          />
        </div>

        {grouped.length > 0 && (
          <div className="space-y-3">
            {grouped.map(([category, items]) => {
              const allOn = items.every((p) => selected.includes(p.id));
              return (
                <div key={category} className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      {CATEGORY_LABEL[category] ?? category}
                    </p>
                    <button
                      type="button"
                      onClick={() => toggleCategory(items)}
                      className="text-xs font-medium text-muted-foreground hover:text-foreground hover:underline"
                    >
                      {allOn ? 'Clear group' : 'Select all'}
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {items.map((p) => {
                      const active = selected.includes(p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => toggle(p.id)}
                          className={cn(
                            'rounded-full border px-3 py-1 text-xs font-medium transition',
                            active
                              ? 'border-primary bg-primary/10 text-primary'
                              : 'border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground',
                          )}
                        >
                          {p.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="border-t border-border pt-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Custom board URLs {customUrls.length > 0 ? `(${customUrls.length})` : ''}
            </p>
            {!showCustomInput && (
              <button
                type="button"
                onClick={() => setShowCustomInput(true)}
                className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
              >
                <Plus className="h-3.5 w-3.5" /> Add custom URL
              </button>
            )}
          </div>

          {showCustomInput && (
            <div className="flex gap-2">
              <Input
                placeholder="https://jobs.somevc.com/jobs"
                value={customUrl}
                onChange={(e) => setCustomUrl(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addCustom();
                  }
                }}
              />
              <Button variant="outline" onClick={addCustom} disabled={!customUrl.trim()}>
                <Plus className="h-4 w-4" /> Add
              </Button>
            </div>
          )}

          {customUrls.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {customUrls.map((u) => (
                <span
                  key={u}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted px-3 py-1 text-xs"
                >
                  {new URL(u).hostname}
                  <button
                    type="button"
                    aria-label={`Remove ${u}`}
                    onClick={() => setCustomUrls((c) => c.filter((x) => x !== u))}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="border-t border-border pt-3.5">
          <JobFilterBar profileYears={profileYears} />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={start} disabled={!canSearch}>
              {status?.running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
              {status?.running
                ? 'Searching boards…'
                : selectedCount > 0
                  ? `Search ${selectedCount} selected board${selectedCount === 1 ? '' : 's'}`
                  : 'Search selected boards'}
            </Button>
            {status?.running && (
              <Button variant="outline" onClick={() => void stopDiscovery().then(refresh)}>
                <Square className="h-3.5 w-3.5" /> Stop
              </Button>
            )}
          </div>
          <p className="text-[11px] text-muted-foreground">
            Opens one board at a time with short pauses. If login or verification appears, finish it in that tab and retry.
          </p>
        </div>
      </Card>

      {/* Live Scan Status */}
      {status && status.platforms.length > 0 && (
        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">
              Last search: &ldquo;{status.query || 'all roles'}&rdquo;
            </h3>
            {status.running && (
              <Badge tone="blue">
                <Loader2 className="mr-1 h-3 w-3 animate-spin" /> In progress
              </Badge>
            )}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {status.platforms.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium text-foreground">{p.name}</p>
                  {p.message && <p className="truncate text-[11px] text-muted-foreground">{p.message}</p>}
                </div>
                <Badge tone={STATE_TONE[p.state]} className="shrink-0">
                  {p.state === 'DONE' ? `${p.found} found` : p.state.replace('_', ' ').toLowerCase()}
                </Badge>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Saved Results */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold">
              Saved in this browser ({jobs.length})
              {typeFiltered.length !== jobs.length && (
                <span className="ml-2 font-normal text-muted-foreground">
                  showing {typeFiltered.length} matching filters
                </span>
              )}
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                className="h-9 w-52 pl-8 text-xs"
                placeholder="Filter saved results…"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={jobs.length === 0}
              onClick={() => {
                if (window.confirm('Remove all saved Startup & VC listings from this browser?')) {
                  void clearDiscovery().then(refresh);
                }
              }}
            >
              <Trash2 className="h-3.5 w-3.5" /> Clear
            </Button>
          </div>
        </div>

        {visibleJobs.length === 0 ? (
          <Card className="p-8 text-center space-y-1">
            <p className="text-sm font-medium">No saved listings yet</p>
            <p className="text-xs text-muted-foreground">
              Select boards above and run a search, or clear your text/experience filter.
            </p>
          </Card>
        ) : (
          <div className="grid gap-3">
            {visibleJobs.map((j) => {
              const isQueued = Boolean(queuedUrls?.[j.url]);
              return (
                <Card
                  key={j.id}
                  className="p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between transition hover:border-primary/40"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={safeHref(j.url) ?? '#'}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold text-sm hover:underline"
                      >
                        {j.title}
                      </a>
                      <Badge>{j.platformName}</Badge>
                      <JobLevelLabel
                        job={{ ...j, minExperience: j.minExperience, maxExperience: j.maxExperience }}
                        className="text-xs"
                      />
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {[j.company, j.location].filter(Boolean).join(' • ') || 'Company not detected'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      size="sm"
                      variant={isQueued ? 'outline' : 'secondary'}
                      disabled={importingId === j.id}
                      onClick={() => void addToQueue(j)}
                    >
                      {importingId === j.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : isQueued ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                      ) : (
                        <ListPlus className="h-3.5 w-3.5" />
                      )}
                      {isQueued ? 'Queued' : 'Add to Queue'}
                    </Button>
                    <a
                      href={safeHref(j.url) ?? '#'}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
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
    </div>
  );
}
