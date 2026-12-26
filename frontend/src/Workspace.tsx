import { SemanticObjectScope } from "./features/chat/object-context";
import { DocsIntent, DocsVisit, docsVisit, useDocsNavigation } from "@/lib/docs-navigation";
import { useOfficeEvents } from "@/lib/office-events";
import { WorkspaceSkeleton } from "@/components/workspace-skeleton";
import { createPageTransition, pageAccess, PageTransition, usePageTransition } from "@/lib/page-transition";
import { PageAgentActions } from "@/features/pages/PageAgentActions";
import { embeddedTracePreview } from "./lib/trace-preview-session";
import { authorizeTracePreview } from "./lib/trace-preview";
import { observePageCommit } from "./lib/performance";
import { pageRoutes } from "./lib/pages/catalog";
import type { ScreenId } from "./screen-ids";
import { type ReactNode, Suspense, useContext, useMemo, useLayoutEffect, useEffect, useRef, useState } from "react";
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import {
  BriefcaseBusiness,
  Database,
  ChevronRight,
  ClipboardList,
  FileText,
  FolderOpen,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRight,
  PanelRightClose,
  Settings as SettingsIcon,
  ShieldCheck,
  UserRoundPlus,
  UsersRound,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { jobListPage } from "./features/job/schema";
import { talentListPage } from "./features/talent/schema";
import { CreateMenu } from "./components/create-menu";
import type { InitialRead, PageAccess, SessionControls } from "./features/auth/AuthGate";
import { AccountMenu } from "./features/auth/AccountMenu";
import { createPageBridge, PageBridgeContext } from "./features/chat/page-bridge";
import { AppSwitcher, DraftGuard, applicationAt, useApplications } from "./features/workspace/Applications";
import { OfficeHeader } from "./features/workspace/OfficeHeader";
import { useUnread } from "./features/workspace/use-unread";
import { PortablePage } from "./features/pages/PortablePage";
import { customPageDirectory } from "./features/pages/custom-pages";
import { ChatDraftContext, type PromptDraft } from "./features/chat/draft-context";

import { DocumentScreen, screens } from "./screens";
import { screen } from "./lib/screen";

const Permissions = screen("permissions", async () => {
  const { AccessCenter, permissionRequest } = await import("./features/semantics/Access");
  return () => <AccessCenter request={permissionRequest} />;
});
const AssistantPanel = screen(
  "assistant",
  () => import("./features/chat/AssistantPanel").then((m) => m.AssistantPanel),
  ({ closeAction }, failed) => (
    <header className="chat-heading">
      <p role="status">{failed ? "Assistant" : "Loading assistant…"}</p>
      {closeAction}
    </header>
  ),
);

function SemanticPageAccess({ children, initial, entry }: {
  children: ReactNode;
  initial?: PageAccess | null;
  entry?: InitialRead;
}) {
  const location = useLocation();
  const uri = location.pathname + location.search;
  const transition = usePageTransition();
  const intent = useContext(DocsIntent);
  // Keep the first read attached to this visit across hash-only changes
  // (for instance opening the assistant). Its payload is consumed once.
  const [firstRead] = useState(entry);
  const visit = useMemo(() =>
    intent && (location.pathname === "/docs" || location.pathname.startsWith("/docs/"))
      ? docsVisit(firstRead) : undefined, [intent, location.pathname, firstRead]);
  useEffect(() => () => visit?.dispose(), [visit]);
  useOfficeEvents("docs", (id) => {
    intent?.invalidate(id);
    if (id) visit?.invalidate(id);
  }, !!visit);
  useOfficeEvents("sheets", (id) => {
    intent?.invalidate(id);
    if (id) visit?.invalidate(id);
  }, !!visit);
  const [checked, setDecision] = useState<PageAccess | undefined>(() =>
    initial?.uri === uri ? initial : undefined,
  );
  const prepared = transition.read(uri, location.state?.accessTicket);
  const decision = prepared ?? checked;
  useLayoutEffect(() => {
    transition.commit(decision?.uri === uri ? decision : undefined);
    if (prepared) setDecision(prepared);
  }, [location.key, transition, prepared, decision, uri]);
  const previous = decision ? new URL(decision.uri, window.location.origin) : undefined;
  const navigation = (search: string) => new Map(new URLSearchParams(search));
  const oldQuery = navigation(previous?.search ?? "");
  const newQuery = navigation(location.search);
  const covered =
    decision?.uri === uri ||
    Boolean(
      previous?.pathname === location.pathname &&
      decision?.navigationKeys?.every((key) => oldQuery.get(key) === newQuery.get(key)),
    );
  useEffect(() => {
    if (covered) return;
    const controller = new AbortController();
    if (visit) {
      screens.docs.preload();
      if (location.pathname !== "/docs") DocumentScreen.preload();
    }
    const access = intent && visit?.start(uri, intent);
    (access ?? pageAccess(uri, controller.signal))
      .then((response) => {
        if (controller.signal.aborted) return;
        if (!response.allowed || response.error) visit?.dispose();
        setDecision(response);
      })
      .catch((error) => {
        if (!controller.signal.aborted) visit?.dispose();
        if (!controller.signal.aborted)
          setDecision({
            uri,
            error: error instanceof Error ? error.message : "Unable to check page access.",
          });
      });
    return () => controller.abort();
  }, [covered, uri, intent, visit, location.pathname]);
  if (!covered || !decision) return <WorkspaceSkeleton label="Checking page access" />;
  if (decision.error) return <p role="alert">{decision.error}</p>;
  if (!decision.allowed) return <p role="alert">This page is not available to your account.</p>;
  return visit ? <DocsVisit.Provider value={visit}>{children}</DocsVisit.Provider> : children;
}

const sections = [
  { path: "/tasks", label: "My Tasks", detail: "Task", icon: ClipboardList },
  {
    path: talentListPage.invocation.route,
    label: talentListPage.display_name,
    detail: "Profile",
    icon: UsersRound,
  },
  {
    path: jobListPage.invocation.route,
    label: jobListPage.display_name,
    detail: "Job",
    icon: BriefcaseBusiness,
  },
  { path: "/applications", label: "Applications", detail: "Application", icon: ClipboardList },
  { path: "/leads", label: "Leads", detail: "Lead", icon: UserRoundPlus },
  { path: "/custom-pages", label: "Custom pages", detail: "Page", icon: FolderOpen },
  { path: "/semantics", label: "Semantics", detail: "Asset", icon: Database },
  { path: "/permissions", label: "Permission Center", detail: "Permissions", icon: ShieldCheck },
  { path: "/settings", label: "Settings", detail: "Settings", icon: SettingsIcon },
];

export function Workspace({ session }: { session?: SessionControls }) {
  const location = useLocation();
  const [transition] = useState(createPageTransition);
  const docs = useDocsNavigation();
  const firstLocation = useRef<typeof location | null>(location);
  if (firstLocation.current !== location) firstLocation.current = null;
  const initialPageAccess = firstLocation.current ? session?.pageAccess : undefined;
  const accessAdmin = session?.accessAdmin ?? false;
  const customPages = customPageDirectory(session);
  const currentApp = applicationAt(location.pathname);
  const office = currentApp.id !== "ats";
  const apps = useApplications(session?.user.id);
  const activeApp =
    apps.domains.flatMap((domain) => domain.applications).find((app) => app.id === currentApp.id) ??
    currentApp;
  const hasMessages = apps.domains.some((domain) => domain.applications.some((app) => app.id === "messages"));
  const unread = useUnread(hasMessages ? session?.user.id : undefined);
  const launcher = { active: activeApp, ...apps, unread };
  useLayoutEffect(() => {
    if (embeddedTracePreview && session?.user.id) authorizeTracePreview();
  }, [session?.user.id]);

  useLayoutEffect(observePageCommit, [location.pathname, location.search]);
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  // Routing belongs to this browser tab; the requested asset chooses the page.
  const [pageBridge] = useState(() =>
    createPageBridge((route) => {
      const target = new URL(route, window.location.origin);
      navigateRef.current({ pathname: target.pathname, search: target.search, hash: window.location.hash },
        target.pathname === "/messages" ? { state: { inbox: true } } : undefined);
    }),
  );
  const [assistantOpen, setAssistantOpen] = useState(() => {
    const chat = new URLSearchParams(location.hash.slice(1));
    return chat.has("thread") || ["codex", "myflicker", "workbuddy"].includes(chat.get("agent") ?? "");
  });
  const [assistantMounted, setAssistantMounted] = useState(assistantOpen);
  const [promptDraft, setPromptDraft] = useState<PromptDraft | null>(null);
  const [navCollapsed, setNavCollapsed] = useState(() => window.matchMedia("(max-width: 900px)").matches);
  useEffect(() => {
    const narrow = window.matchMedia("(max-width: 900px)");
    const update = (event: MediaQueryListEvent) => setNavCollapsed(event.matches);
    narrow.addEventListener("change", update);
    return () => narrow.removeEventListener("change", update);
  }, []);
  const assistantPanel = useRef<HTMLElement>(null);
  const assistantTrigger = useRef<HTMLButtonElement>(null);
  const moveAssistantFocus = useRef(false);
  const portablePage = location.pathname.startsWith("/mf/users/");
  const section = portablePage
    ? sections.find((section) => section.path === "/custom-pages")!
    : (sections.find(({ path }) => location.pathname === path || location.pathname.startsWith(path + "/")) ??
      sections[1]);
  const isDetail = portablePage || location.pathname.startsWith(section.path + "/");
  let detailLabel = portablePage
    ? (customPages.pages.find((page) => page.route === location.pathname)?.name ?? "User page")
    : section.detail;
  if (!portablePage && location.pathname.includes("/applications/")) detailLabel = "Application";
  else if (!portablePage && location.pathname.endsWith("/new"))
    detailLabel = "New " + section.detail.toLowerCase();
  else if (!portablePage && location.pathname.endsWith("/edit"))
    detailLabel = "Edit " + section.detail.toLowerCase();
  const scrollPositions = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const main = document.getElementById("main-content");
    if (!main) return;
    const key = location.pathname + location.search;
    const target = scrollPositions.current.get(key) ?? 0;
    let restoring = true;
    const restore = () => {
      if (!restoring) return;
      main.scrollTop = target;
      if (main.scrollTop >= target) restoring = false;
    };
    restore();
    const observer = new ResizeObserver(restore);
    if (main.firstElementChild) observer.observe(main.firstElementChild);
    const remember = () => {
      if (!restoring) scrollPositions.current.set(key, main.scrollTop);
    };
    main.addEventListener("scroll", remember);
    return () => {
      observer.disconnect();
      main.removeEventListener("scroll", remember);
    };
  }, [location.pathname, location.search]);
  const talentLink = { pathname: "/talent", hash: location.hash };

  useEffect(() => pageBridge.routeChanged(location.pathname), [pageBridge, location.pathname]);

  useEffect(() => {
    document.title = (office ? activeApp.name : isDetail ? detailLabel : section.label) + " · Enterprise AI";
  }, [office, activeApp, isDetail, detailLabel, section.label]);

  useEffect(() => {
    if (!moveAssistantFocus.current) return;
    moveAssistantFocus.current = false;
    (assistantOpen ? assistantPanel.current : assistantTrigger.current)?.focus();
  }, [assistantOpen]);

  function openAssistant() {
    moveAssistantFocus.current = true;
    setAssistantMounted(true);
    setAssistantOpen(true);
  }

  const closeAssistant = (
    <Button
      type="button"
      size="icon-sm"
      variant="ghost"
      title="Close assistant"
      aria-label="Close assistant"
      onClick={() => {
        moveAssistantFocus.current = true;
        setAssistantOpen(false);
      }}
    >
      <PanelRightClose aria-hidden="true" />
    </Button>
  );
  const navAction = navCollapsed ? "Expand navigation" : "Collapse navigation";

  const userId = session?.user.id;
  function renderScreen(id: ScreenId) {
    switch (id) {
      case "docs":
      case "sheets":
      case "calendar":
      case "messages":
      case "people": {
        const View = screens[id];
        return <View userId={userId} />;
      }
      case "semantics":
        return <screens.semantics userId={userId} accessAdmin={accessAdmin} />;
      case "custom-pages": {
        const Directory = screens[id];
        return <Directory directory={customPages} />;
      }
      case "talent-profile": {
        const Profile = screens[id];
        return <Profile currentUserId={userId} />;
      }
      default: {
        const View = screens[id];
        return <View />;
      }
    }
  }
  return (
    <SemanticObjectScope>
    <ChatDraftContext.Provider
      value={{
        pending: promptDraft,
        insert: (document) => {
          setPromptDraft({ id: crypto.randomUUID(), document });
          openAssistant();
        },
        consumed: (id) => setPromptDraft((current) => (current?.id === id ? null : current)),
      }}
    >
      <PageBridgeContext.Provider value={pageBridge}>
        <DocsIntent.Provider value={session?.user.id ? docs : null}>
        <div
          className="workspace-shell"
          data-office={office}
          data-minutes-open={new URLSearchParams(location.search).get("editor") === "minutes"}
          data-assistant={assistantOpen}
          data-nav-collapsed={!office && navCollapsed}
        >
          <DraftGuard />
          <a
            href="#main-content"
            className="skip-link"
            onClick={(event) => {
              event.preventDefault();
              document.getElementById("main-content")?.focus();
            }}
          >
            Skip to content
          </a>
          {!office && (
            <aside className="workspace-nav" aria-label="Workspace navigation">
              <div className="workspace-nav-header">
                <AppSwitcher {...launcher} compact={navCollapsed} />
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  title={navAction}
                  aria-label={navAction}
                  aria-expanded={!navCollapsed}
                  aria-controls="workspace-directory"
                  onClick={() => setNavCollapsed((collapsed) => !collapsed)}
                >
                  {navCollapsed ? (
                    <PanelLeftOpen aria-hidden="true" />
                  ) : (
                    <PanelLeftClose aria-hidden="true" />
                  )}
                </Button>
              </div>
              <nav id="workspace-directory" aria-label="Main navigation">
                {sections
                  .filter((section) => section.path !== "/permissions" || accessAdmin)
                  .map(({ path, label, icon: Icon }) => (
                    <div key={path}>
                      <Link
                        to={{ pathname: path, hash: location.hash }}
                        aria-current={section.path === path ? (isDetail ? "location" : "page") : undefined}
                        className="workspace-nav-link"
                        aria-label={label}
                      >
                        <Icon size={17} aria-hidden="true" />
                        <span>{label}</span>
                      </Link>
                      {path === "/custom-pages" && customPages.pages.length > 0 && (
                        <div className="custom-pages-nav" role="group" aria-label="Custom pages">
                          {customPages.pages.map((page) => (
                            <Link
                              key={page.assetPath}
                              to={{ pathname: page.route, hash: location.hash }}
                              className="workspace-nav-link"
                              aria-current={location.pathname === page.route ? "page" : undefined}
                              aria-label={page.name}
                            >
                              <FileText size={15} aria-hidden="true" />
                              <span>{page.name}</span>
                            </Link>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
              </nav>
              {session && <AccountMenu session={session} collapsed={navCollapsed} />}
            </aside>
          )}

          <div className="workspace-body">
            <header className="workspace-header">
              {office && (
                <div className="office-app-switch">
                  <AppSwitcher {...launcher} compact />
                </div>
              )}
              <nav className="breadcrumbs" aria-label="Breadcrumb">
                {office ? (
                  activeApp.home === location.pathname ? (
                    <span aria-current="page">{activeApp.name}</span>
                  ) : (
                    <Link className="font-semibold" to={{ pathname: activeApp.home, hash: location.hash }}>
                      {activeApp.name}
                    </Link>
                  )
                ) : isDetail ? (
                  <>
                    <Link to={{ pathname: section.path, hash: location.hash, search: location.search }}>
                      {section.label}
                    </Link>
                    <ChevronRight size={13} aria-hidden="true" />
                    <span aria-current="page">{detailLabel}</span>
                  </>
                ) : (
                  <span aria-current="page">{section.label}</span>
                )}
              </nav>
              {office ? (
                <OfficeHeader trigger={assistantTrigger} expanded={assistantOpen} open={openAssistant} />
              ) : (
                <div className="workspace-header-actions">
                  <PageAgentActions />
                  <CreateMenu />
                  {!assistantOpen && (
                    <Button
                      ref={assistantTrigger}
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={openAssistant}
                      aria-expanded={false}
                      aria-controls="workspace-assistant"
                    >
                      <PanelRight data-icon="inline-start" aria-hidden="true" />
                      Assistant
                    </Button>
                  )}
                </div>
              )}
              {office && session && (
                <div className="office-account">
                  <AccountMenu session={session} collapsed />
                </div>
              )}
            </header>
            <main id="main-content" className="workspace-main" tabIndex={-1}>
              <PortablePage key={session?.user.id} active={portablePage} />
              {!portablePage && (
                <Suspense fallback={<WorkspaceSkeleton label={"Opening " + activeApp.name} />}>
                  {office && !session ? (
                    <div className="talent-content">
                      <h1>Sign in to use {activeApp.name}</h1>
                      <p>Open a workspace with an approved account.</p>
                    </div>
                  ) : (
                    <PageTransition.Provider value={transition}>
                    <Routes>
                      <Route
                        path="/permissions"
                        element={
                          accessAdmin ? (
                            <Permissions />
                          ) : (
                            <p role="alert">Permission administration is restricted.</p>
                          )
                        }
                      />
                      <Route path="/mf/*" element={null} />
                      {pageRoutes.map((route) => (
                        <Route
                          key={route.path}
                          path={route.path}
                          element={
                            route.screen === "semantics" ? (
                              renderScreen(route.screen)
                            ) : (
                              <SemanticPageAccess initial={initialPageAccess} entry={firstLocation.current ? session?.initialRead : undefined}>
                                {renderScreen(route.screen)}
                              </SemanticPageAccess>
                            )
                          }
                        />
                      ))}
                      <Route path="/applications/new" element={<Navigate to="/talent/new" replace />} />
                      <Route
                        path="/semantics/import"
                        element={<Navigate to={{ pathname: "/semantics", hash: location.hash }} replace />}
                      />
                      <Route path="*" element={<Navigate to={talentLink} replace />} />
                    </Routes>
                    </PageTransition.Provider>
                  )}
                </Suspense>
              )}
            </main>
          </div>
          <aside
            ref={assistantPanel}
            tabIndex={-1}
            className="workspace-assistant"
            id="workspace-assistant"
            hidden={!assistantOpen}
            aria-label="Agent assistant"
          >
            {assistantMounted && <AssistantPanel userId={session?.user.id} closeAction={closeAssistant} />}
          </aside>
        </div>
        </DocsIntent.Provider>
      </PageBridgeContext.Provider>
    </ChatDraftContext.Provider>
    </SemanticObjectScope>
  );
}
