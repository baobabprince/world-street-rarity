import { useEffect, useState } from 'preact/hooks';
import {
  MAX_COMPARE, clearCompare, compareHref, getCompare, prettifyCityId,
  removeFromCompare, subscribeCompare,
} from '../lib/compare';

/** Fixed bottom tray for the compare list. Renders nothing when empty.
 *  Mount once in the app shell; state lives in lib/compare (localStorage). */
export function CompareTray() {
  const [list, setList] = useState<string[]>(() => getCompare());

  useEffect(() => {
    setList(getCompare());
    return subscribeCompare(setList);
  }, []);

  if (!list.length) return null;

  return (
    <div class="compare-tray" role="region" aria-label="Cities selected for comparison">
      <span class="compare-tray-status" role="status" aria-live="polite">
        {list.length} {list.length === 1 ? 'city' : 'cities'} selected for comparison
        {list.length >= MAX_COMPARE ? ` (maximum ${MAX_COMPARE})` : ''}
      </span>
      <span class="tray-label compare-tray-label">
        Compare <span class="compare-tray-count num">{list.length}/{MAX_COMPARE}</span>
      </span>
      {list.map((id) => {
        const [cc, slug] = id.split('/');
        const label = prettifyCityId(id);
        return (
          <span key={id} class="compare-chip">
            <a class="compare-chip-label" href={`#/city/${cc}/${slug}`}>{label}</a>
            <button
              type="button" class="compare-chip-remove"
              aria-label={`Remove ${label} from comparison`}
              onClick={() => removeFromCompare(id)}
            >
              ×
            </button>
          </span>
        );
      })}
      {list.length >= MAX_COMPARE && <span class="compare-tray-full">Max {MAX_COMPARE} cities</span>}
      <button type="button" class="btn compare-btn compare-clear" onClick={() => clearCompare()}>
        Clear
      </button>
      <a
        class={`btn primary compare-btn compare-go${list.length < 2 ? ' is-single' : ''}`}
        href={compareHref(list)}
        aria-label={list.length < 2
          ? 'Compare — add at least one more city for a side-by-side view'
          : `Compare ${list.length} cities side by side`}
      >
        Compare →
      </a>
    </div>
  );
}
