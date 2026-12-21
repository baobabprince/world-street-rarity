import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs build script, no types
import { SHARE_PAGES, sharePageHtml } from '../../scripts/build-share-pages.mjs';
import { CHAPTERS } from './stories';

describe('OG share stubs', () => {
  it('covers every story chapter slug, in sync with CHAPTERS', () => {
    expect(SHARE_PAGES.map((p: { slug: string }) => p.slug))
      .toEqual(CHAPTERS.map((c) => c.slug));
  });
  it('emits OG meta and a redirect into the hash route', () => {
    const html = sharePageHtml(SHARE_PAGES[0]);
    expect(html).toContain('property="og:title"');
    expect(html).toContain('summary_large_image');
    expect(html).toContain('../../#/stories/cliches');
    expect(html).toContain('https://baobabprince.github.io/world-street-rarity/og.png');
  });
});
