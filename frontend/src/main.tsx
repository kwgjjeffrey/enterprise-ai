import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider, matchPath, Route, Routes } from "react-router-dom";
import { PortalRootProvider } from "@/components/omni/portal";
import { AuthGate } from "@/features/auth/AuthGate";
import { AgentConnect } from "@/features/auth/AgentConnect";
import { initializePerformance } from "./lib/performance";
import { embeddedTracePreview, localTracePreview } from "./lib/trace-preview-session";
import { mountTracePreview } from "./lib/trace-preview";
import { prefetchInitialPage } from "./lib/api";
import { entryRoutes } from "./lib/pages/entry-routes.generated";
import { screen } from "./lib/screen";
import { DocumentScreen, screens, Workbook, TaskEditor } from "./screens";
import { canonicalRecruitmentPath } from "./lib/recruitment-route";
import "./styles.css";

initializePerformance();
if (localTracePreview || embeddedTracePreview) {
  const stopTracePreview = mountTracePreview();
  if (import.meta.hot) import.meta.hot.dispose(stopTracePreview);
}

// Resolve bookmarks before prefetch, authorization and the standalone interview entry.
const canonical = canonicalRecruitmentPath(window.location.pathname, window.location.search);
if (canonical) history.replaceState(history.state, "", canonical + location.search + location.hash);
const { pathname, search } = window.location;
const firstPage = entryRoutes.find(({ path }) => matchPath({ path, end: true }, pathname));
const firstPageAccess = firstPage && firstPage.screen !== "semantics" ? pathname + search : undefined;
const initial = pathname === "/" ? "talent-list" : firstPage?.screen;
prefetchInitialPage(initial);

// Signed-out visitors need no feature code. After AuthGate, load the shell
// and just the requested screen in parallel. Permissions still gate mounting.
const Workspace = screen("workspace", () => {
  if (initial) screens[initial].preload();
  if (firstPage?.path.includes(":id") && initial === "sheets") Workbook.preload();
  if (firstPage?.path.includes(":id") && initial === "task-lists") TaskEditor.preload();
  return import("./Workspace").then((m) => m.Workspace);
});
const VideoEntry = screens["video-interview"];
const videoRoute = entryRoutes.find(({ screen }) => screen === "video-interview")!.path;
const router = createBrowserRouter([
  {
    path: "*",
    element: (
      <Routes>
        <Route path={videoRoute} element={<VideoEntry />} />
        <Route
          path="*"
          element={
            <AuthGate initialPage={firstPageAccess}>
              {(session) =>
                window.location.pathname === "/agent/connect" ? (
                  <AgentConnect session={session} />
                ) : (
                  <Workspace key={session?.user.id ?? "public"} session={session} />
                )
              }
            </AuthGate>
          }
        />
      </Routes>
    ),
  },
]);
const root = document.getElementById("root")!;
function mount() {
  createRoot(root).render(
    <PortalRootProvider el={root}>
      <RouterProvider router={router} />
    </PortalRootProvider>,
  );
}

// A protected HTML entry already has usable links or readable text. Keep it
// visible until the requested screen can take over, including on slow links.
// On failure, mount the normal retry UI. AuthGate still owns every session.
if (initial === "docs" && root.querySelector("#docs-opening")) {
  const modules: Promise<unknown>[] = [Workspace.ready(), screens.docs.ready()];
  if (pathname !== "/docs") modules.push(DocumentScreen.ready());
  const takeOver = () => {
    // Never remove a link between pointer-down and click. Keyboard focus is
    // handed to the same file when the interactive library is ready.
    if (!root.querySelector("#docs-opening a:active")) return mount();
    const resume = () => {
      window.clearTimeout(fallback);
      window.removeEventListener("pointerup", resume);
      window.removeEventListener("pointercancel", resume);
      window.removeEventListener("blur", resume);
      window.setTimeout(mount, 0);
    };
    const fallback = window.setTimeout(resume, 1500);
    window.addEventListener("pointerup", resume);
    window.addEventListener("pointercancel", resume);
    window.addEventListener("blur", resume);
  };
  void Promise.all(modules).then(takeOver, takeOver);
} else {
  mount();
}
