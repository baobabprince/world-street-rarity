import { useEffect, useState } from 'preact/hooks';
import { parseRoute, type Route } from './router';
import { loadSummary } from './data/client';
import { Footer, Header, PageHead } from './components/ui';
import { Home } from './views/Home';
import { Atlas, Cities, Lab, Method, Names, Stories } from './views/Sections';
import { CityProfile, CountryProfile, NameProfile, ConceptProfile } from './views/Profiles';
import { Compare } from './views/Compare';
import { CompareTray } from './components/CompareTray';

export function App() {
  const [route, setRoute] = useState<Route>(() => parseRoute(location.hash));
  const [updated, setUpdated] = useState<string | undefined>(undefined);

  useEffect(() => {
    const onHash = () => {
      const next = parseRoute(location.hash);
      setRoute((prev) => { if (prev.path !== next.path) scrollTo({ top: 0 }); return next; });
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
    case 'stories': view = <Stories />; break;
    case 'method': view = <Method />; break;
    case 'city': view = <CityProfile cc={route.params.cc} slug={route.params.slug} />; break;
    case 'country': view = <CountryProfile cc={route.params.cc} />; break;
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
      <Header route={route.name} />
      {view}
      <Footer updated={updated} />
      <CompareTray />
    </>
  );
}
