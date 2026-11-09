import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { ChevronRight, PanelLeftClose, PanelLeftOpen, PanelRight, PanelRightClose, ScanFace, UsersRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TalentDetail } from "./features/talent/TalentDetail";
import { TalentList } from "./features/talent/TalentList";
import "./styles.css";

const AssistantPanel = lazy(() => import("./features/chat/AssistantPanel").then(({ AssistantPanel }) => ({ default: AssistantPanel })));

function Workspace() {
  const location = useLocation();
  const [assistantOpen, setAssistantOpen] = useState(() => new URLSearchParams(location.hash.slice(1)).has("thread"));
  const [assistantMounted, setAssistantMounted] = useState(assistantOpen);
  const [navCollapsed, setNavCollapsed] = useState(() => window.matchMedia("(max-width: 900px)").matches);
  const assistantPanel = useRef<HTMLElement>(null);
  const assistantTrigger = useRef<HTMLButtonElement>(null);
  const moveAssistantFocus = useRef(false);
  const isDetail = /^\/talent\/[^/]+$/.test(location.pathname);
  const talentLink = { pathname: "/talent", hash: location.hash };

  useEffect(() => {
    document.title = isDetail ? "Candidate Profile · ATS Workspace" : "Talent Pool · ATS Workspace";
  }, [isDetail]);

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

  return <div className="workspace-shell" data-assistant={assistantOpen} data-nav-collapsed={navCollapsed}>
    <a href="#main-content" className="skip-link" onClick={(event) => {
      event.preventDefault();
      document.getElementById("main-content")?.focus();
    }}>Skip to content</a>
    <aside className="workspace-nav" aria-label="Workspace navigation">
      <div className="workspace-nav-header">
        <Link to={talentLink} className="workspace-brand" aria-label="ATS Workspace">
          <span className="brand-mark"><ScanFace size={21} strokeWidth={1.65} aria-hidden="true" /></span>
          <span className="brand-text"><strong>ATS Workspace</strong><small>Recruiting</small></span>
        </Link>
        <Button type="button" size="icon-sm" variant="ghost" title={navAction} aria-label={navAction}
          aria-expanded={!navCollapsed} aria-controls="workspace-directory" onClick={() => setNavCollapsed((collapsed) => !collapsed)}>
          {navCollapsed ? <PanelLeftOpen aria-hidden="true" /> : <PanelLeftClose aria-hidden="true" />}
        </Button>
      </div>
      <nav id="workspace-directory" aria-label="Main navigation">
        <Link to={talentLink} aria-current={isDetail ? "location" : "page"} className="workspace-nav-link" aria-label="Talent Pool">
          <UsersRound size={17} aria-hidden="true" /><span>Talent Pool</span>
        </Link>
      </nav>
      <div className="nav-footer"><span aria-hidden="true" /><p>Recruiting workspace</p></div>
    </aside>

    <div className="workspace-body">
      <header className="workspace-header">
        <nav className="breadcrumbs" aria-label="Breadcrumb">
          {isDetail ? <><Link to={{ ...talentLink, search: location.search }}>Talent Pool</Link><ChevronRight size={13} aria-hidden="true" /><span aria-current="page">Profile</span></>
            : <span aria-current="page">Talent Pool</span>}
        </nav>
        {!assistantOpen && <Button ref={assistantTrigger} type="button" variant="outline" size="sm" onClick={openAssistant}
          aria-expanded={false} aria-controls="workspace-assistant">
          <PanelRight data-icon="inline-start" aria-hidden="true" />Assistant
        </Button>}
      </header>
      <main id="main-content" className="workspace-main" tabIndex={-1}>
        <Routes>
          <Route path="/talent" element={<TalentList />} />
          <Route path="/talent/:id" element={<TalentDetail />} />
          <Route path="*" element={<Navigate to={talentLink} replace />} />
        </Routes>
      </main>
    </div>
    <aside ref={assistantPanel} tabIndex={-1} className="workspace-assistant" id="workspace-assistant" hidden={!assistantOpen} aria-label="Codex assistant">
      {assistantMounted && <Suspense fallback={<header className="chat-heading"><p role="status">Loading assistant…</p>{closeAssistant}</header>}>
        <AssistantPanel closeAction={closeAssistant} />
      </Suspense>}
    </aside>
  </div>;
}

createRoot(document.getElementById("root")!).render(<BrowserRouter><Workspace /></BrowserRouter>);
