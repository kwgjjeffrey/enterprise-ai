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
import { DocumentScreen, screens, Workbook } from "./screens";
import "./styles.css";

initializePerformance();
if (localTracePreview || embeddedTracePreview) {
  const stopTracePreview = mountTracePreview();
  if (import.meta.hot) import.meta.hot.dispose(stopTracePreview);
}

const { pathname, search } = window.location;
const firstPage = entryRoutes.find(({ path }) => matchPath({ path, end: true }, pathname));
const firstPageAccess = firstPage && firstPage.screen !== "semantics" ? pathname + search : undefined;
const initial = pathname === "/" ? "talent-list" : firstPage?.screen;
prefetchInitialPage(initial);

// Signed-out visitors need no feature code. After AuthGate, load the shell
// and just the requested screen in parallel. Permissions still gate mounting.
const Workspace = screen("workspace", () => {
  if (initial) screens[initial].preload();
  if (firstPage?.path.includes(":id")) {
    if (initial === "docs") DocumentScreen.preload();
    if (initial === "sheets") Workbook.preload();
  }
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
createRoot(document.getElementById("root")!).render(
  <PortalRootProvider el={document.getElementById("root")}>
    <RouterProvider router={router} />
  </PortalRootProvider>,
);
