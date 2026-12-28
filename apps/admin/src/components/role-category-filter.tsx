'use client';

import { JOB_ROLE_CATEGORIES, JOB_ROLE_GROUPS } from '@applypilot/config';

export function RoleCategoryFilter({
  value,
  onChange,
}: {
  value: string[];
  onChange: (categories: string[]) => void;
}) {
  return (
    <details className="rounded-md border border-zinc-800/90 bg-zinc-950/60 p-3">
      <summary className="cursor-pointer text-xs font-medium text-zinc-200">
        Role Categories{' '}
        <span className="ml-1 font-normal text-zinc-400">
          {value.length ? `${value.length} selected` : 'All roles'}
        </span>
      </summary>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] text-zinc-400">
          Select any categories. Use Employment Type to narrow them further.
        </p>
        {value.length > 0 && (
          <button
            type="button"
            onClick={() => onChange([])}
            className="text-[11px] text-sky-400 hover:underline"
          >
            Clear categories
          </button>
        )}
      </div>
      <div className="mt-3 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {JOB_ROLE_GROUPS.map((group) => (
          <fieldset key={group} className="min-w-0">
            <legend className="mb-2 text-[11px] font-medium text-zinc-300">{group}</legend>
            <div className="flex flex-wrap gap-1.5">
              {JOB_ROLE_CATEGORIES.filter((role) => role.group === group).map((role) => {
                const active = value.includes(role.id);
                return (
                  <button
                    key={role.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      onChange(active ? value.filter((id) => id !== role.id) : [...value, role.id])
                    }
                    className={
                      active
                        ? 'rounded-full border border-emerald-500/60 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-300 transition'
                        : 'rounded-full border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-[11px] text-zinc-400 hover:border-zinc-700 hover:text-zinc-200 transition'
                    }
                  >
                    {role.label}
                  </button>
                );
              })}
            </div>
          </fieldset>
        ))}
      </div>
    </details>
  );
}
