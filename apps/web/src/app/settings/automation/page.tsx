'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useMutation } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import type { AutomationMode } from '@applypilot/shared-types';
import { AppGate } from '@/components/app-gate';
import { useAuth } from '@/components/providers';
import { Badge, Button, Card } from '@/components/ui';
import { apiFetch } from '@/lib/api';

const MODES: Array<{
  mode: AutomationMode;
  title: string;
  description: string;
  badge: string;
}> = [
  {
    mode: 'AUTOFILL',
    title: 'Autofill Mode',
    description: 'Fills detected ATS fields and prepares suggested answers; you manually review and submit.',
    badge: 'Manual Submit',
  },
  {
    mode: 'APPROVAL',
    title: 'Approval Mode (Default)',
    description:
      'AI prepares the complete application packet (resume, answers, missing fields) and waits for your explicit approval before submission.',
    badge: 'Recommended',
  },
  {
    mode: 'RESTRICTED_AUTOMATION',
    title: 'Restricted Automation Mode',
    description:
      'Submits completed applications when JobSpirit can identify the final Submit action. Sign-in and verification must be completed on the employer’s site.',
    badge: 'Guarded',
  },
];

export default function AutomationSettingsPage() {
  return (
    <AppGate>
      <AutomationSettingsContent />
    </AppGate>
  );
}

function AutomationSettingsContent() {
  const { settings, refreshUser } = useAuth();
  const [selectedMode, setSelectedMode] = useState<AutomationMode>(
    settings?.automationMode ?? 'APPROVAL',
  );
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: (automationMode: AutomationMode) =>
      apiFetch('/settings', {
        method: 'PATCH',
        body: JSON.stringify({ automationMode }),
      }),
    onSuccess: async () => {
      await refreshUser();
      setSavedMsg('Automation policy updated.');
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <Link href="/settings" className="mb-3 inline-flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to Settings
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">Automation Settings</h1>
        <p className="text-sm text-muted-foreground">
          Control safety gates, approval requirements, and ATS submission behavior.
        </p>
      </div>

      {savedMsg && (
        <div className="rounded-lg border border-border bg-card px-4 py-2.5 text-sm">{savedMsg}</div>
      )}

      <div className="grid gap-4">
        {MODES.map((item) => (
          <Card
            key={item.mode}
            className={`p-5 cursor-pointer transition ${
              selectedMode === item.mode ? 'border-primary ring-1 ring-primary' : ''
            }`}
            onClick={() => setSelectedMode(item.mode)}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <input
                  type="radio"
                  checked={selectedMode === item.mode}
                  onChange={() => setSelectedMode(item.mode)}
                />
                <h2 className="font-semibold">{item.title}</h2>
              </div>
              <Badge tone={item.mode === 'APPROVAL' ? 'green' : 'blue'}>{item.badge}</Badge>
            </div>
            <p className="mt-2 text-sm text-muted-foreground pl-6">{item.description}</p>
          </Card>
        ))}
      </div>

      <Button onClick={() => mutation.mutate(selectedMode)} disabled={mutation.isPending}>
        {mutation.isPending ? 'Saving...' : 'Save Automation Mode'}
      </Button>
    </div>
  );
}
