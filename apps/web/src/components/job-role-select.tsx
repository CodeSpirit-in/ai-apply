'use client';

import { JOB_ROLE_CATEGORIES, JOB_ROLE_GROUPS, resolveJobRoleCategory } from '@applypilot/config';
import { Badge } from '@/components/ui';

export function JobRoleSelect({ value, onChange }: { value: string; onChange: (category: string) => void }) {
  return (
    <select
      aria-label="Role category"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className="h-10 min-w-0 rounded-lg border border-border bg-background px-3 text-sm"
    >
      <option value="">All Role Categories</option>
      {JOB_ROLE_GROUPS.map((group) => (
        <optgroup key={group} label={group}>
          {JOB_ROLE_CATEGORIES.filter((role) => role.group === group).map((role) => (
            <option key={role.id} value={role.id}>
              {role.label}
            </option>
          ))}
        </optgroup>
      ))}
      <option value="OTHER">Other Roles</option>
    </select>
  );
}

export function JobRoleLabel({ category }: { category?: string | null }) {
  const role = category ? resolveJobRoleCategory(category) : undefined;
  return role ? <Badge>{role.label}</Badge> : null;
}
