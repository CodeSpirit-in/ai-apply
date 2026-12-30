import React, { useEffect, useRef } from 'react';
import { CircleAlert, CircleCheck, ListChecks, LoaderCircle } from 'lucide-react';
import { Card } from '@/components/ui';

export interface CareerRunEvent {
  id: number;
  title: string;
  detail: string;
  needsAttention?: boolean;
}

export function CareerRunActivity({ events, busy }: { events: CareerRunEvent[]; busy: string }) {
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [events]);
  return (
    <Card className="space-y-4 p-5 xl:sticky xl:top-6" aria-labelledby="career-activity-title">
      <h2 id="career-activity-title" className="flex items-center gap-2 font-semibold">
        <ListChecks className="h-4 w-4 text-primary" aria-hidden="true" /> Tool activity
      </h2>
      {busy && <p role="status" className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-sm">
        <LoaderCircle className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />{busy}
      </p>}
      {events.length === 0 && !busy && <p className="text-sm text-muted-foreground">Scan a career page to see what JobSpirit finds and what needs your review.</p>}
      {events.length > 0 && (
        <div ref={log} role="log" aria-label="Career outreach progress" className="max-h-[32rem] overflow-y-auto">
          <ol className="space-y-4">
            {events.map((event) => {
              const Icon = event.needsAttention ? CircleAlert : CircleCheck;
              return <li key={event.id} className="grid grid-cols-[1rem_minmax(0,1fr)] items-start gap-2.5">
                <Icon className={event.needsAttention ? 'mt-0.5 h-4 w-4 text-amber-600' : 'mt-0.5 h-4 w-4 text-primary'} aria-hidden="true" />
                <div>
                  <p className="text-sm font-medium">{event.title}</p>
                  <p className="break-words text-xs leading-5 text-muted-foreground">{event.detail}</p>
                </div>
              </li>;
            })}
          </ol>
        </div>
      )}
    </Card>
  );
}
