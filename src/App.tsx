import CommitDetail from "./components/Detail/CommitDetail";
import ErrorScreen from "./components/ErrorScreen";
import CommitGraph from "./components/Graph/CommitGraph";
import Header from "./components/Header";
import Sidebar from "./components/Sidebar/Sidebar";
import Welcome from "./components/Welcome";
import { useRepoStore } from "./store/useRepoStore";

function App() {
  const repo = useRepoStore((s) => s.repo);
  const error = useRepoStore((s) => s.error);
  const errorCode = useRepoStore((s) => s.errorCode);
  const dismissError = useRepoStore((s) => s.dismissError);
  const retry = useRepoStore((s) => s.retry);

  if (errorCode === "GitNotFound") return <ErrorScreen />;
  if (!repo) return <Welcome />;

  return (
    <div className="layout">
      <Sidebar />
      <main className="main-area">
        <Header />
        {error && (
          <div role="alert" className="error error-banner">
            <span>{error}</span>
            <button onClick={() => void retry()}>Reintentar</button>
            <button aria-label="Cerrar" onClick={dismissError}>
              ×
            </button>
          </div>
        )}
        <CommitGraph />
      </main>
      <CommitDetail />
    </div>
  );
}

export default App;
