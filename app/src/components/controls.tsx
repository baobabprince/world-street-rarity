import { useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { GRADIENT_STOPS } from '../lib/metrics';
import { citationSnippet, copyText, shareUrl } from '../lib/export';
import { fmt } from './ui';

export function Field({ label, children, hint }: {
  label: string; children: ComponentChildren; hint?: string;
}) {
  return (
    <label class="ctl-field">
      <span class="ctl-label">{label}</span>
      {children}
      {hint && <span class="ctl-hint">{hint}</span>}
    </label>
  );
}

export function Select({ value, onChange, options, ariaLabel }: {
  value: string;
  onChange: (v: string) => void;
  options: readonly (readonly [string, string])[];
  ariaLabel: string;
}) {
  return (
    <select
      class="ctl-select" value={value} aria-label={ariaLabel}
      onChange={(e) => onChange((e.target as HTMLSelectElement).value)}
    >
      {options.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
    </select>
  );
}

export function Toggle({ checked, onChange, label }: {
  checked: boolean; onChange: (v: boolean) => void; label: string;
}) {
  return (
    <label class="ctl-toggle">
      <input
        type="checkbox" checked={checked}
        onChange={(e) => onChange((e.target as HTMLInputElement).checked)}
      />
      <span>{label}</span>
    </label>
  );
}

export const MIN_STREETS_OPTIONS = [20, 50, 100, 250, 500, 1000] as const;

export function MinStreetsSelect({ value, onChange }: {
  value: number; onChange: (v: number) => void;
}) {
  return (
    <Select
      ariaLabel="Minimum streets" value={String(value)}
      onChange={(v) => onChange(Number(v))}
      options={MIN_STREETS_OPTIONS.map((n) => [String(n), `≥ ${fmt(n)} streets`] as const)}
    />
  );
}

/** Gradient legend with domain end labels. */
export function GradientLegend({ lo, hi, unit, digits = 0 }: {
  lo: number; hi: number; unit?: string; digits?: number;
}) {
  const stops = GRADIENT_STOPS.map(([t, c]) => `${c} ${t * 100}%`).join(', ');
  return (
    <div class="legend" role="img" aria-label={`Colour scale from ${fmt(lo, digits)}${unit ?? ''} to ${fmt(hi, digits)}${unit ?? ''}`}>
      <span class="num">{fmt(lo, digits)}{unit}</span>
      <span class="legend-bar" style={{ background: `linear-gradient(90deg, ${stops})` }} />
      <span class="num">{fmt(hi, digits)}{unit}</span>
    </div>
  );
}

/** Share / citation buttons used across Atlas & Lab panels. */
export function ShareButtons({ updatedAt }: { updatedAt?: string }) {
  const [msg, setMsg] = useState('');
  const flash = (m: string) => { setMsg(m); setTimeout(() => setMsg(''), 2400); };
  return (
    <span class="share-buttons">
      <button class="btn small" onClick={async () =>
        flash(await copyText(shareUrl()) ? 'Link copied' : 'Copy failed')}>Copy share link</button>
      <button class="btn small" onClick={async () =>
        flash(await copyText(citationSnippet(updatedAt)) ? 'Citation copied' : 'Copy failed')}>Copy citation</button>
      {msg && <span class="muted small" role="status">{msg}</span>}
    </span>
  );
}

export function Caveat({ children }: { children: ComponentChildren }) {
  return <p class="caveat">{children}</p>;
}
