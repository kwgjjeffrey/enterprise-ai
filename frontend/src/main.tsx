import { WorkspaceSkeleton } from "@/components/workspace-skeleton";
import { request } from "@/lib/api";
import { AccessCenter, permissionRequest } from "@/features/semantics/Access";
import { PageAgentActions } from "@/features/pages/PageAgentActions";
import { embeddedTracePreview, localTracePreview } from "./lib/trace-preview-session";
import { authorizeTracePreview, mountTracePreview } from "./lib/trace-preview";
import { prefetchInitialPage } from "./lib/api";
import { Settings } from "./features/settings/Settings";
import {ChannelSources} from "./features/settings/ChannelSources";
import {Departments} from "./features/settings/Departments";
import { initializePerformance, observePageCommit } from "./lib/performance";
import { pageRoutes } from "./lib/pages/catalog";
import type { ScreenId } from "./screen-ids";
import { type ReactNode } from "react";
import { lazy, Suspense, useLayoutEffect, useEffect, useRef, useState } from "react";
import { PortalRootProvider } from "./components/omni/portal";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider, matchPath, Link, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { BriefcaseBusiness, Database, ChevronRight, ClipboardList, FileText, FolderOpen, PanelLeftClose, PanelLeftOpen, PanelRight, PanelRightClose, Settings as SettingsIcon, ShieldCheck, UserRoundPlus, UsersRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MyTasks } from "./features/activity/Tasks";
import { TalentDetail } from "./features/talent/TalentDetail";
import { TalentList } from "./features/talent/TalentList";
import { EditJob, JobDetail, JobList } from "./features/job/Jobs";
import { jobListPage } from "./features/job/schema";
import { talentListPage } from "./features/talent/schema";
import { videoPage } from "./features/video/schema";
import { CreateMenu } from "./components/create-menu";
import { EditTalent } from "./features/talent/EditTalent";
import { ApplicationList } from "./features/application/Applications";
import { EditLead, LeadDetail, LeadList } from "./features/lead/Leads";
import { AuthGate, type PageAccess, type SessionControls } from "./features/auth/AuthGate";
import { AgentConnect } from "./features/auth/AgentConnect";
import { AccountMenu } from "./features/auth/AccountMenu";
import { createPageBridge, PageBridgeContext } from "./features/chat/page-bridge";
import "./styles.css";
import { AppRail, AppSwitcher, DraftGuard, applicationAt, useApplications } from "./features/workspace/Applications";
import { OfficeHeader } from "./features/workspace/OfficeHeader";
import { useUnread } from "./features/workspace/use-unread";
import {PortablePage} from './features/pages/PortablePage';
import {CustomPages} from './features/pages/CustomPages';
import {customPageDirectory} from './features/pages/custom-pages';
import { ChatDraftContext, type PromptDraft } from './features/chat/draft-context';

type SemanticsScreen = typeof import("./features/semantics/Semantics").Semantics;
let semanticsModule: Promise<SemanticsScreen> | undefined;
let loadedSemantics: SemanticsScreen | undefined;
function loadSemantics() {
  return semanticsModule ??= import("./features/semantics/Semantics").then(module => {
    loadedSemantics = module.Semantics;
    return loadedSemantics;
  }).catch(error => {
    semanticsModule = undefined;
    throw error;
  });
}

function SemanticsScreen({ userId, accessAdmin }: { userId?: string; accessAdmin: boolean }) {
  const [Screen, setScreen] = useState(() => loadedSemantics);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (Screen) return;
    let active = true;
    loadSemantics().then(component => {
      if (active) setScreen(() => component);
    }, () => {
      if (active) setFailed(true);
    });
    return () => { active = false; };
  }, [Screen, attempt]);
  if (Screen) return <Screen userId={userId} accessAdmin={accessAdmin}/>;
  if (failed) return <div role="alert">Could not load Semantics. <Button variant="outline" onClick={() => {
    setFailed(false);
    setAttempt(value => value + 1);
  }}>Retry</Button></div>;
  return <WorkspaceSkeleton label="Loading Semantics"/>;
}
const AssistantPanel = lazy(() => import("./features/chat/AssistantPanel").then(({ AssistantPanel }) => ({ default: AssistantPanel })));
const Docs = lazy(() => import("./features/docs/Docs").then(({ Docs }) => ({ default: Docs })));
const Sheets = lazy(() => import("./features/sheets/Sheets").then(({ Sheets }) => ({ default: Sheets })));
const Calendar = lazy(() => import("./features/calendar/Calendar").then(({ Calendar }) => ({ default: Calendar })));
const People = lazy(() => import("./features/people/People").then(({ People }) => ({ default: People })));
const Messages = lazy(() => import("./features/messages/Messages").then(({ Messages }) => ({ default: Messages })));
const VideoEntry = lazy(() => import("./features/video/VideoInterview").then(({ VideoEntry }) => ({ default: VideoEntry })));

function SemanticPageAccess({ children, initial }: { children: ReactNode; initial?: PageAccess | null }) {
  const location = useLocation();
  const uri = location.pathname + location.search;
  const [decision, setDecision] = useState<PageAccess | undefined>(() => initial?.uri === uri ? initial : undefined);
  const previous = decision ? new URL(decision.uri, window.location.origin) : undefined;
  const navigation = (search: string) => new Map(new URLSearchParams(search));
  const oldQuery = navigation(previous?.search ?? "");
  const newQuery = navigation(location.search);
  const covered = decision?.uri === uri || Boolean(previous?.pathname === location.pathname
    && decision?.navigationKeys?.every(key => oldQuery.get(key) === newQuery.get(key)));
  useEffect(() => {
    if (covered) return;
    const controller = new AbortController();
    request<PageAccess>(`/api/semantics/page-access?${new URLSearchParams({uri})}`, {signal: controller.signal})
      .then(response => setDecision({...response, uri}))
      .catch(error => {
        if (!controller.signal.aborted) setDecision({uri, error: error instanceof Error ? error.message : "Unable to check page access."});
      });
    return () => controller.abort();
  }, [covered, uri]);
  if (!covered || !decision) return <WorkspaceSkeleton label="Checking page access"/>;
  if (decision.error) return <p role="alert">{decision.error}</p>;
  if (!decision.allowed) return <p role="alert">This page is not available to your account.</p>;
  return children;
}

const sections = [
  { path: "/tasks", label: "My Tasks", detail: "Task", icon: ClipboardList },
  { path: talentListPage.invocation.route, label: talentListPage.display_name, detail: "Profile", icon: UsersRound },
  { path: jobListPage.invocation.route, label: jobListPage.display_name, detail: "Job", icon: BriefcaseBusiness },
  { path: "/applications", label: "Applications", detail: "Application", icon: ClipboardList },
  { path: "/leads", label: "Leads", detail: "Lead", icon: UserRoundPlus },
  { path: "/custom-pages", label: "Custom pages", detail: "Page", icon: FolderOpen },
  { path: "/semantics", label: "Semantics", detail: "Asset", icon: Database },
  { path: "/permissions", label: "Permission Center", detail: "Permissions", icon: ShieldCheck },
  { path: "/settings", label: "Settings", detail: "Settings", icon: SettingsIcon },
];

function Workspace({ session }: { session?: SessionControls }) {
  const location = useLocation();
  const firstLocation = useRef<typeof location | null>(location);
  if (firstLocation.current !== location) firstLocation.current = null;
  const initialPageAccess = firstLocation.current ? session?.pageAccess : undefined;
  const accessAdmin = session?.accessAdmin ?? false;
  const customPages = customPageDirectory(session);
  const activeApp = applicationAt(location.pathname);
  const office = activeApp.id !== "ats";
  const apps = useApplications(session?.user.id);
  const hasMessages = apps.domains.some(domain => domain.applications.some(app => app.id === "messages"));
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
  const [pageBridge] = useState(() => createPageBridge((route) => {
    const target = new URL(route, window.location.origin);
    navigateRef.current({ pathname: target.pathname, search: target.search, hash: window.location.hash });
  }));
  const [assistantOpen, setAssistantOpen] = useState(() => {
    const chat = new URLSearchParams(location.hash.slice(1));
    return chat.has("thread") || ['codex', 'myflicker', 'workbuddy'].includes(chat.get('agent') ?? '');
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
  const portablePage=location.pathname.startsWith('/mf/users/');
  const section = portablePage?sections.find(section=>section.path==='/custom-pages')!:sections.find(({ path }) => location.pathname === path || location.pathname.startsWith(path + "/")) ?? sections[1];
  const isDetail = portablePage||location.pathname.startsWith(section.path + "/");
  let detailLabel = portablePage?customPages.pages.find(page=>page.route===location.pathname)?.name??'User page':section.detail;
  if (!portablePage && location.pathname.includes("/applications/")) detailLabel = "Application";
  else if (!portablePage && location.pathname.endsWith("/new")) detailLabel = "New " + section.detail.toLowerCase();
  else if (!portablePage && location.pathname.endsWith("/edit")) detailLabel = "Edit " + section.detail.toLowerCase();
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
    const remember = () => { if (!restoring) scrollPositions.current.set(key, main.scrollTop); };
    main.addEventListener("scroll", remember);
    return () => { observer.disconnect(); main.removeEventListener("scroll", remember); };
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

  const closeAssistant = <Button type="button" size="icon-sm" variant="ghost" title="Close assistant" aria-label="Close assistant"
    onClick={() => {
      moveAssistantFocus.current = true;
      setAssistantOpen(false);
    }}>
    <PanelRightClose aria-hidden="true" />
  </Button>;
  const navAction = navCollapsed ? "Expand navigation" : "Collapse navigation";

  const userId = session?.user.id;
  const screens: Record<ScreenId,ReactNode> = {
    docs:<Docs userId={userId}/>, sheets:<Sheets userId={userId}/>, calendar:<Calendar userId={userId}/>,
    messages:<Messages userId={userId}/>, people:<People userId={userId}/>,
    "custom-pages":<CustomPages directory={customPages}/>,
    "semantics":<SemanticsScreen userId={session?.user.id} accessAdmin={accessAdmin}/>,
    "settings":<Settings/>,
    "settings-departments":<Departments/>,
    "settings-channel-sources":<ChannelSources/>,
    "video-interview":<VideoEntry/>,
    "tasks":<MyTasks/>,"talent-list":<TalentList/>,"talent-profile":<TalentDetail currentUserId={session?.user.id}/>,
    "talent-editor":<EditTalent/>,"application-list":<ApplicationList/>,
    "job-list":<JobList/>,"job-detail":<JobDetail/>,"job-editor":<EditJob/>,
    "lead-list":<LeadList/>,"lead-profile":<LeadDetail/>,"lead-editor":<EditLead/>,
  };
  return <ChatDraftContext.Provider value={{pending:promptDraft,insert:document=>{setPromptDraft({id:crypto.randomUUID(),document});openAssistant();},consumed:id=>setPromptDraft(current=>current?.id===id?null:current)}}><PageBridgeContext.Provider value={pageBridge}><div className="workspace-shell" data-office={office} data-minutes-open={new URLSearchParams(location.search).get("editor")==="minutes"} data-assistant={assistantOpen} data-nav-collapsed={office || navCollapsed}>
    <DraftGuard/>
    <a href="#main-content" className="skip-link" onClick={(event) => {
      event.preventDefault();
      document.getElementById("main-content")?.focus();
    }}>Skip to content</a>
    <aside className="workspace-nav" aria-label="Workspace navigation">
      <div className="workspace-nav-header">
        <AppSwitcher {...launcher} compact={office || navCollapsed}/>
        {!office && <Button type="button" size="icon-sm" variant="ghost" title={navAction} aria-label={navAction}
          aria-expanded={!navCollapsed} aria-controls="workspace-directory" onClick={() => setNavCollapsed((collapsed) => !collapsed)}>
          {navCollapsed ? <PanelLeftOpen aria-hidden="true" /> : <PanelLeftClose aria-hidden="true" />}
        </Button>}
      </div>
      {office ? <AppRail {...launcher}/> : <nav id="workspace-directory" aria-label="Main navigation">
        {sections.filter(section => section.path !== "/permissions" || accessAdmin).map(({ path, label, icon: Icon }) => <div key={path}><Link to={{ pathname: path, hash: location.hash }}
          aria-current={section.path === path ? (isDetail ? "location" : "page") : undefined} className="workspace-nav-link" aria-label={label}>
          <Icon size={17} aria-hidden="true" /><span>{label}</span>
        </Link>{path==='/custom-pages'&&customPages.pages.length>0&&<div className="custom-pages-nav" role="group" aria-label="Custom pages">
          {customPages.pages.map(page=><Link key={page.assetPath} to={{pathname:page.route,hash:location.hash}} className="workspace-nav-link" aria-current={location.pathname===page.route?'page':undefined} aria-label={page.name}><FileText size={15} aria-hidden="true"/><span>{page.name}</span></Link>)}
        </div>}</div>)}
      </nav>}
      {session && <AccountMenu session={session} collapsed={office || navCollapsed} />}
    </aside>

    <div className="workspace-body">
      <header className="workspace-header">
        {office && <div className="mobile-app-switch"><AppSwitcher {...launcher} compact/></div>}
        <nav className="breadcrumbs" aria-label="Breadcrumb">
          {office ? (activeApp.home === location.pathname
            ? <span aria-current="page">{activeApp.name}</span>
            : <Link className="font-semibold" to={{pathname:activeApp.home, hash:location.hash}}>{activeApp.name}</Link>) : isDetail ? <><Link to={{ pathname: section.path, hash: location.hash, search: location.search }}>{section.label}</Link><ChevronRight size={13} aria-hidden="true" /><span aria-current="page">{detailLabel}</span></>
            : <span aria-current="page">{section.label}</span>}
        </nav>
        {office ? <OfficeHeader trigger={assistantTrigger} expanded={assistantOpen} open={openAssistant}/> : <div className="workspace-header-actions">
          <PageAgentActions />
          <CreateMenu />
          {!assistantOpen && <Button ref={assistantTrigger} type="button" variant="outline" size="sm" onClick={openAssistant}
            aria-expanded={false} aria-controls="workspace-assistant">
            <PanelRight data-icon="inline-start" aria-hidden="true" />Assistant
          </Button>}
        </div>}
        {office && session && <div className="office-mobile-account"><AccountMenu session={session} collapsed/></div>}
      </header>
      <main id="main-content" className="workspace-main" tabIndex={-1}>
        <PortablePage key={session?.user.id} active={portablePage}/>
        {!portablePage && <Suspense fallback={<WorkspaceSkeleton label={"Opening " + activeApp.name}/>}>
        {office && !session ? <div className="talent-content"><h1>Sign in to use {activeApp.name}</h1><p>Open a workspace with an approved account.</p></div> : <Routes>
          <Route path="/permissions" element={accessAdmin ? <AccessCenter request={permissionRequest}/> : <p role="alert">Permission administration is restricted.</p>}/>
          <Route path="/mf/*" element={null}/>
          {pageRoutes.map(route=><Route key={route.path} path={route.path} element={route.screen === "semantics" ? screens[route.screen] : <SemanticPageAccess initial={initialPageAccess}>{screens[route.screen]}</SemanticPageAccess>}/>)}
          <Route path="/applications/new" element={<Navigate to="/talent/new" replace/>}/>
          <Route path="/semantics/import" element={<Navigate to={{pathname:'/semantics',hash:location.hash}} replace/>}/>
          <Route path="*" element={<Navigate to={talentLink} replace/>}/>
        </Routes>}</Suspense>}
      </main>
    </div>
    <aside ref={assistantPanel} tabIndex={-1} className="workspace-assistant" id="workspace-assistant" hidden={!assistantOpen} aria-label="Agent assistant">
      {assistantMounted && <Suspense fallback={<header className="chat-heading"><p role="status">Loading assistant…</p>{closeAssistant}</header>}>
        <AssistantPanel userId={session?.user.id} closeAction={closeAssistant} />
      </Suspense>}
    </aside>
  </div></PageBridgeContext.Provider></ChatDraftContext.Provider>;
}

initializePerformance();
if (localTracePreview || embeddedTracePreview) {
  const stopTracePreview = mountTracePreview();
  if (import.meta.hot) import.meta.hot.dispose(stopTracePreview);
}
const firstPage = pageRoutes.find(route => matchPath({path:route.path,end:true},window.location.pathname));
if (firstPage?.screen === "semantics") void loadSemantics().catch(() => {});
const firstPageAccess = firstPage && firstPage.screen !== "semantics" ? window.location.pathname + window.location.search : undefined;
prefetchInitialPage(window.location.pathname === "/" ? "talent-list" : firstPage?.screen);
const router = createBrowserRouter([{ path: "*", element:
  <Suspense fallback={<WorkspaceSkeleton label="Loading workspace"/>}>
    <Routes>
      <Route path={videoPage.invocation.route} element={<VideoEntry/>}/>
      <Route path="*" element={<AuthGate initialPage={firstPageAccess}>{session =>
        window.location.pathname === "/agent/connect"
          ? <AgentConnect session={session} />
          : <Workspace key={session?.user.id ?? "public"} session={session} />
      }</AuthGate>}/>
    </Routes>
  </Suspense>
}]);
createRoot(document.getElementById("root")!).render(
  <PortalRootProvider el={document.getElementById("root")}>
    <RouterProvider router={router}/>
  </PortalRootProvider>
);
