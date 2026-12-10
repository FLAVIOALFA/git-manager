import { useEffect, useState } from "react";
import CommitDetail from "./components/Detail/CommitDetail";
import DiffOverlay from "./components/Detail/DiffOverlay";
import ErrorScreen from "./components/ErrorScreen";
import CommitGraph from "./components/Graph/CommitGraph";
import Header from "./components/Header";
import BranchDropMenu from "./components/Merge/BranchDropMenu";
import ConflictResolver from "./components/Merge/ConflictResolver";
import CloneRepoModal from "./components/Providers/CloneRepoModal";
import CreatePrModal from "./components/PullRequests/CreatePrModal";
import ProviderSettingsModal from "./components/Settings/ProviderSettingsModal";
import Sidebar from "./components/Sidebar/Sidebar";
import ToastStack from "./components/ToastStack";
import Welcome from "./components/Welcome";
import { useRepoStore } from "./store/useRepoStore";

const PANE_STORAGE_KEY = "kraken-clone:pane-widths:v1";
const DEFAULT_LEFT = 250;
const DEFAULT_RIGHT = 390;

function loadPaneWidths(): { left: number; right: number } {
  try {
    const raw = window.localStorage.getItem(PANE_STORAGE_KEY);
    if (!raw) return { left: DEFAULT_LEFT, right: DEFAULT_RIGHT };
    const p = JSON.parse(raw) as { left?: number; right?: number };
    return {
      left: Math.min(380, Math.max(185, Math.round(p.left ?? DEFAULT_LEFT))),
      right: Math.min(560, Math.max(290, Math.round(p.right ?? DEFAULT_RIGHT))),
    };
  } catch {
    return { left: DEFAULT_LEFT, right: DEFAULT_RIGHT };
  }
}

function App() {
  const repo = useRepoStore((s) => s.repo);
  const error = useRepoStore((s) => s.error);
  const errorCode = useRepoStore((s) => s.errorCode);
  const dismissError = useRepoStore((s) => s.dismissError);
  const retry = useRepoStore((s) => s.retry);
  const refreshProviders = useRepoStore((s) => s.refreshProviders);
  const restoreSession = useRepoStore((s) => s.restoreSession);
  const autoFetchIntervalSec = useRepoStore((s) => s.autoFetchIntervalSec);

  const [panes, setPanes] = useState(loadPaneWidths);
  const [resizing, setResizing] = useState<"left" | "right" | null>(null);

  useEffect(() => {
    void refreshProviders();
    void restoreSession();
  }, [refreshProviders, restoreSession]);

  useEffect(() => {
    const repoPath = repo?.path;
    if (!repoPath || autoFetchIntervalSec <= 0) return;
    const intervalMs = autoFetchIntervalSec * 1000;
    const startedAt = Date.now();

    const maybeAutoFetch = () => {
      if (document.visibilityState === "hidden") return;
      void useRepoStore.getState().autoFetch();
    };

    const onReturn = () => {
      if (document.visibilityState === "hidden") return;
      const last = useRepoStore.getState().lastFetchedAt ?? startedAt;
      if (Date.now() - last >= intervalMs) {
        void useRepoStore.getState().autoFetch();
      }
    };

    const timerId = window.setInterval(maybeAutoFetch, intervalMs);
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);

    return () => {
      window.clearInterval(timerId);
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [repo?.path, autoFetchIntervalSec]);

  useEffect(() => {
    try {
      window.localStorage.setItem(PANE_STORAGE_KEY, JSON.stringify(panes));
    } catch {
      // ignore storage errors
    }
  }, [panes]);

  const startPaneResize = (side: "left" | "right", e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = side === "left" ? panes.left : panes.right;
    setResizing(side);
    document.body.style.cursor = "col-resize";

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      setPanes((prev) =>
        side === "left"
          ? { ...prev, left: Math.min(380, Math.max(185, Math.round(startW + dx))) }
          : { ...prev, right: Math.min(560, Math.max(290, Math.round(startW - dx))) },
      );
    };
    const onUp = () => {
      setResizing(null);
      document.body.style.cursor = "";
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  if (errorCode === "GitNotFound") return <ErrorScreen />;

  const sharedOverlays = (
    <>
      <ProviderSettingsModal />
      <CloneRepoModal />
    </>
  );

  if (!repo) {
    return (
      <>
        <Welcome />
        <ToastStack placement="viewport" />
        {sharedOverlays}
      </>
    );
  }

  return (
    <div className="app-shell">
      <Header />
      <div className="layout">
        <Sidebar width={panes.left} />
        <div
          className={`panel-resizer${resizing === "left" ? " active" : ""}`}
          onMouseDown={(e) => startPaneResize("left", e)}
          onDoubleClick={() => setPanes((p) => ({ ...p, left: DEFAULT_LEFT }))}
          title="Arrastrá para ajustar el panel · Doble click para resetear"
        />
        <main className="main-area">
          {error && (
            <div role="alert" className="error error-banner">
              <span>{error}</span>
              <button onClick={() => void retry()}>Retry</button>
              <button aria-label="Close" onClick={dismissError}>
                ×
              </button>
            </div>
          )}
          <div className="center-workspace">
            <ToastStack placement="workspace" />
            <CommitGraph />
            <DiffOverlay />
          </div>
        </main>
        <div
          className={`panel-resizer${resizing === "right" ? " active" : ""}`}
          onMouseDown={(e) => startPaneResize("right", e)}
          onDoubleClick={() => setPanes((p) => ({ ...p, right: DEFAULT_RIGHT }))}
          title="Arrastrá para ajustar el panel · Doble click para resetear"
        />
        <CommitDetail width={panes.right} />
      </div>

      <BranchDropMenu />
      <ConflictResolver />
      <CreatePrModal />
      {sharedOverlays}
    </div>
  );
}

export default App;
