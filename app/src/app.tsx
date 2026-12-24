import { useEffect, useState } from 'preact/hooks';
import type { ComponentType } from 'preact';
import { Skeleton } from './components/ui';
import { parseRoute, type Route } from './router';
import { loadSummary } from './data/client';
import { Footer, Header, PageHead } from './components/ui';
import { Home } from './views/Home';
import { Cities, Method, Names } from './views/Sections';
import { CityProfile, CountryProfile, StateProfile, NameProfile, ConceptProfile } from './views/Profiles';

/* Atlas (MapLibre), Lab and Compare are code-split: first paint stays lean. */
function lazyView(load: () => Promise<{ default: ComponentType<{ query: string }> }>) {
  return function LazyView({ query }: { query: string }) {
    const [Comp, setComp] = useState<ComponentType<{ query: string }> | null>(null);
    useEffect(() => { load().then((m) => setComp(() => m.default)).catch(() => {}); }, []);
    return Comp ? <Comp query={query} /> : (
      <main><div class="wrap" style={{ paddingTop: 48 }}><Skeleton lines={8} /></div></main>
    );
  };
}
const Atlas = lazyView(() => import('./views/Atlas').then((m) => ({ default: m.Atlas })));
const Lab = lazyView(() => import('./views/Lab').then((m) => ({ default: m.Lab })));
const Compare = lazyView(() => import('./views/Compare').then((m) => ({ default: m.Compare })));
/* Stories chunk carries all 7 chapters; data (stories.json) lazy-loads too. */
function LazyStories({ slug }: { slug?: string }) {
  const [Comp, setComp] = useState<ComponentType<{ slug?: string }> | null>(null);
  useEffect(() => {
    import('./views/Stories').then((m) => setComp(() => (props: { slug?: string }) =>
      props.slug ? <m.StoryChapter slug={props.slug} /> : <m.StoriesIndex />)).catch(() => {});
  }, []);
  return Comp ? <Comp slug={slug} /> : (
    <main><div class="wrap" style={{ paddingTop: 48 }}><Skeleton lines={8} /></div></main>
  );
}
import { CompareTray } from './components/CompareTray';

export function App() {
  const [route, setRoute] = useState<Route>(() => parseRoute(location.hash));
  const [updated, setUpdated] = useState<string | undefined>(undefined);

  useEffect(() => {
    const onHash = () => {
      const next = parseRoute(location.hash);
      setRoute((prev) => {
        if (prev.path !== next.path) {
          scrollTo({ top: 0 });
          const label = next.name === 'home' ? 'An Atlas of Street Names'
            : next.name.charAt(0).toUpperCase() + next.name.slice(1);
          document.title = `World Street Rarity — ${label}`;
          requestAnimationFrame(() =>
            document.getElementById('main')?.focus({ preventScroll: true }));
        }
        return next;
      });
    };
    addEventListener('hashchange', onHash);
    loadSummary().then((s) => setUpdated(s.updated_at)).catch(() => {});
    return () => removeEventListener('hashchange', onHash);
  }, []);

  let view;
  switch (route.name) {
    case 'home': view = <Home />; break;
    case 'atlas': view = <Atlas query={route.query} />; break;
    case 'names': view = <Names />; break;
    case 'cities': view = <Cities query={route.query} />; break;
    case 'lab': view = <Lab query={route.query} />; break;
    case 'stories': view = <LazyStories />; break;
    case 'story': view = <LazyStories slug={route.params.slug} />; break;
    case 'method': view = <Method query={route.query} />; break;
    case 'city': view = <CityProfile cc={route.params.cc} slug={route.params.slug} />; break;
    case 'country': view = <CountryProfile cc={route.params.cc} />; break;
    case 'state': view = <StateProfile code={route.params.cc} />; break;
    case 'name': view = <NameProfile nameKey={route.params.key} />; break;
    case 'concept': view = <ConceptProfile id={route.params.id} />; break;
    case 'compare': view = <Compare query={route.query} />; break;
    default:
      view = (
        <main>
          <PageHead eyebrow="404" title="This street does not exist">
            The address <code>{route.path}</code> is not in the atlas. <a href="#/">Return home</a>.
          </PageHead>
        </main>
      );
  }

  return (
    <>
      <Header route={route.name === 'story' ? 'stories' : route.name} />
      <div id="main" tabIndex={-1}>{view}</div>
      <Footer updated={updated} />
      <CompareTray />
    </>
  );
}
