import type { ComponentName } from "./agent-prompts";

export type LocalComponent = Exclude<ComponentName, "page"> | "daemon";
export type LocalView = "installed" | "source";
type LocalPart = {
  name?: string;
  version: string;
  platform?: string;
  preview: string;
  size: number;
  sha256: string;
  protocol?: number;
};
type PagePart = { buildId: string; version: string };
export type AppDetail = {
  id?: string;
  owned: boolean;
  publisher: string;
  assetPath?: string;
  shared: boolean;
  manifest: {
    name: string;
    title: string;
    version: string;
    components: { page?: PagePart; skill?: LocalPart; local?: LocalPart; daemon?: LocalPart };
  };
};
export type Entry = {
  id?: string;
  name: string;
  title: string;
  owned: boolean;
  publisher: string;
  version: string;
  skill: boolean;
  local: boolean;
  daemon: boolean;
  assetPath?: string;
};
export type Preview = {
  state: "missing" | "installed" | "running" | "unreachable" | "stopped" | "unavailable" | "offline" | "source";
  sameRelease?: boolean;
  path?: string;
  preview?: string;
  scheduled?: boolean;
  pid?: number;
  tasks?: number;
  uptime?: number;
  version?: string;
};
export function versionLabel(version: string) {
  return /^\d+\.\d+\.\d+$/.test(version) ? "v" + version : "";
}
export function localPreview(
  userId: string,
  releaseId: string,
  component: LocalComponent,
  view: LocalView,
  show: (value: Preview) => void,
) {
  // No paths, credentials, file requests or commands are accepted by this endpoint.
  const address = new URL("/api/agent-apps", import.meta.env.VITE_ATS_DAEMON_URL || "ws://127.0.0.1:4184");
  address.search = new URLSearchParams({ userId, releaseId, component, view }).toString();
  let socket: WebSocket | undefined;
  let finished = false;
  const finish = (data?: Preview) => {
    if (!finished) {
      finished = true;
      window.clearTimeout(timer);
      show(data ?? { state: "offline" });
      socket?.close();
    }
  };
  const timer = window.setTimeout(() => finish(), 3500);
  try {
    socket = new WebSocket(address);
    socket.onclose = () => finish();
    socket.onerror = () => finish();
    socket.onmessage = (event) => {
      try {
        finish(JSON.parse(event.data));
      } catch {
        finish();
      }
    };
  } catch {
    finish();
  }
  return () => {
    finished = true;
    window.clearTimeout(timer);
    socket?.close();
  };
}
