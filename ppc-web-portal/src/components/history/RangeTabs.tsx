'use client';

import { RANGES, RANGE_KEYS, type RangeKey } from '@/lib/history-core';

// Período del historial: vale para todas las tiras a la vez
export function RangeTabs({ value, onChange }: { value: RangeKey; onChange: (key: RangeKey) => void }) {
  return (
    <div role="radiogroup" aria-label="Período" className="inline-flex rounded-[10px] border border-line p-0.5">
      {RANGE_KEYS.map((key) => {
        const selected = key === value;
        return (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(key)}
            className={`min-h-[38px] rounded-lg px-3.5 text-[14px] font-semibold transition-colors duration-150 ${
              selected ? 'bg-ink text-white' : 'text-ink-soft hover:text-ink'
            }`}
          >
            {RANGES[key].label}
          </button>
        );
      })}
    </div>
  );
}
