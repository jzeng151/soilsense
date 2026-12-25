import { useI18n } from "./i18n";
import { useCallback, useEffect, useMemo, useState, lazy, Suspense } from "react";
import { landingRedirect } from "./components/explore/location";
const ExplorePage = lazy(() => import('./pages/ExplorePage').then(m => ({ default: m.ExplorePage })));
const DemoFarmsPage = lazy(() => import('./pages/DemoFarmsPage').then(m => ({ default: m.DemoFarmsPage })));
import { FieldWatchPage } from "./pages/FieldWatchPage";
import { LanguageProvider } from "./i18n";
import { HowItWorksPage } from "./pages/HowItWorksPage";
import { DocsAdmin } from "./components/DocsAdmin";
import { ScoutSessionProvider, useScoutSession } from "./ScoutSession";
import { GUEST_ID } from "./chats";
import { ExploreRail, NavAccountContext, NavRailProvider, type RailHref } from "./components/explore/ExploreRail";
import { ScoutPage } from "./pages/ScoutPage";
import { SettingsPage } from "./pages/SettingsPage";
import { SourcesPage } from "./pages/SourcesPage";
import { LivePage } from "./pages/LivePage";
import { AuthPage, signInResult, TeamOnlyPage } from "./pages/AuthPage";
import type { User } from "./auth";
import { useSession } from "./session";

export type Route = "planner" | "scout" | "live" | "sources" | "how-it-works" | "settings" | "signin" | "explore" | "demo";
type WorkspaceRoute = Route | "admin/docs";
/** Which rail link is highlighted on each Shell route (Explore and Demo render their own rail). */
const RAIL_CURRENT: Record<WorkspaceRoute, RailHref | null> = {
  planner: "#/field-watch", scout: "#/scout", live: "#/live", sources: "#/sources", "how-it-works": "#/how-it-works",
  settings: "#/settings", signin: "#/signin", explore: "#/explore", demo: "#/demo", "admin/docs": null,
};
const routeFromHash = (): WorkspaceRoute => {
  const h = window.location.hash;
  if (h === "#/field-watch" || h === "#/planner") return "planner";
  if (h.startsWith("#/explore")) return "explore";
  if (h === "#/demo") return "demo";
  if (h === "#/admin/docs") return "admin/docs";
  if (h.startsWith("#/scout")) return "scout";
  if (h.startsWith("#/sources")) return "sources";
  if (h === "#/how-it-works") return "how-it-works";
  if (h.startsWith("#/live")) return "live";
  if (h.startsWith("#/settings")) return "settings";
  if (h.startsWith("#/signin")) return "signin";
  return "planner";
};

/**
 * The app opens straight away for everyone: no account needed for the planner, Scout or Sources.
 * Anyone can sign in with Google; only team admins can open Settings, which edits the live phone agent.
 */
export function Shell() {
  const { user, signOut, signOutFailed } = useSession();

  return (
    <LanguageProvider><NavRailProvider><ScoutSessionProvider ownerId={user?.id ?? GUEST_ID} accountPending={user === undefined}><Workspace
      key={user?.id ?? GUEST_ID}
      user={user}
      signOutFailed={signOutFailed}
      onSignOut={signOut}
    /></ScoutSessionProvider></NavRailProvider></LanguageProvider>
  );
}

function skipNavigation() {
  const content = document.getElementById("content");
  if (!content) return;
  content.focus();
  // Explore and Demo put the rail *inside* main. Skip those stops for the next Tab too,
  // without hiding the icons or disabling pointer interaction.
  const stops = content.querySelectorAll<HTMLElement>(".explore-rail :is(a, button):not([tabindex])");
  stops.forEach(el => { el.tabIndex = -1; });
  content.addEventListener("blur", () => stops.forEach(el => el.removeAttribute("tabindex")), { once: true });
}

function Workspace({ user, signOutFailed, onSignOut }: { user: User | null | undefined; signOutFailed: boolean; onSignOut: () => void }) {
  const { t: tx, text: localize } = useI18n();
  const [route, setRoute] = useState<WorkspaceRoute>(routeFromHash);
  // Read together with the route, so the two never describe different addresses.
  const [signIn, setSignIn] = useState(signInResult);
  const [exploreVisited, setExploreVisited] = useState(route === "explore");
  useEffect(() => { if (route === "explore") setExploreVisited(true); }, [route]);
  const [exploreLanding, setExploreLanding] = useState(false);
  useEffect(() => {
    let active = true;
    fetch('/api/ui/status').then(r => r.ok ? r.json() : null).then(status => {
      if (!active) return;
      const enabled = status?.exploreLanding === true;
      setExploreLanding(enabled);
      const redirect = landingRedirect(window.location.hash, enabled);
      if (redirect) window.location.hash = redirect;
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  const { activeId } = useScoutSession();

  useEffect(() => {
    const onHash = () => {
      const redirect = landingRedirect(window.location.hash, exploreLanding);
      if (redirect) window.location.hash = redirect;
      else {
        setRoute(routeFromHash());
        setSignIn(signInResult());
      }
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [exploreLanding]);

  const go = useCallback((r: Route) => {
    setRoute(r);
    const hash = r === "planner" ? "#/field-watch" : `#/${r}`;
    if (window.location.hash !== hash) window.location.hash = hash;
  }, []);
  useEffect(() => { if (user && route === "signin" && !signIn.error) go("planner"); }, [user, route, signIn.error, go]);
  const account = useMemo(() => ({ user: user ?? null, onSignOut }), [user, onSignOut]);

  return (
    <NavAccountContext.Provider value={account}>
    <a className="skip-link" href="#content" onClick={(e) => { e.preventDefault(); skipNavigation(); }}>
      {tx("Skip to main content")}
    </a>
    {signOutFailed && <p className="auth-error signout-error" role="alert">{localize("Couldn't sign you out. Check your connection and try again.")}</p>}
    {/* Keep the selected field, exact plan and active tab when opening full chat. */}
    {(exploreVisited || route === "explore") && <div hidden={route !== "explore"}>
      <Suspense fallback={<main aria-busy="true">Soil Sense…</main>}><ExplorePage active={route === "explore"} /></Suspense>
    </div>}
    {route === "demo" ? <Suspense fallback={<main aria-busy="true">Soil Sense…</main>}><DemoFarmsPage /></Suspense> : route === "explore" ? null : (
    <div className={`shell route-${route}`}>
      {/* One navigation for every page: the same rail as Explore and Demo, solid because no map sits behind it. */}
      <ExploreRail solid current={RAIL_CURRENT[route]} />
      <div className="shell-main" id="content" tabIndex={-1}>
        {route === "admin/docs" ? (
          <DocsAdmin />
        ) : route === "scout" ? (
          // Wait to learn whose chats to open; typing here would be lost, or saved for the wrong person.
          user === undefined ? <main aria-busy="true">Soil Sense…</main> : <ScoutPage key={activeId} />
        ) : route === "live" ? (
          <LivePage />
        ) : route === "how-it-works" ? (
          <HowItWorksPage />
        ) : route === "sources" ? (
          <SourcesPage />
        ) : route === "settings" || route === "signin" ? (
          user === undefined ? (
            <main aria-busy="true">Soil Sense…</main>
          ) : !user ? (
            <AuthPage error={signIn.error} next={route === "settings" ? "settings" : signIn.next} />
          ) : route === "signin" ? (
            // Switching accounts failed: say so, and whose account is still open.
            signIn.error ? <AuthPage error={signIn.error} next={signIn.next} signedInAs={user.email} /> : null
          ) : user.isAdmin ? (
            <SettingsPage accountId={user.id} />
          ) : (
            <TeamOnlyPage />
          )
        ) : (
          <FieldWatchPage />
        )}
      </div>
    </div>
    )}
    </NavAccountContext.Provider>
  );
}
