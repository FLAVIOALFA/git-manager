import CommitDetail from "./components/Detail/CommitDetail";
import CommitGraph from "./components/Graph/CommitGraph";
import Sidebar from "./components/Sidebar/Sidebar";
import Welcome from "./components/Welcome";
import { useRepoStore } from "./store/useRepoStore";

function App() {
  const repo = useRepoStore((s) => s.repo);
  const error = useRepoStore((s) => s.error);

  if (!repo) return <Welcome />;

  return (
    <div className="layout">
      <Sidebar />
      <main className="main-area">
        <h2 className="repo-title">{repo.name}</h2>
        {error && <p role="alert" className="error">{error}</p>}
        <CommitGraph />
      </main>
      <CommitDetail />
    </div>
  );
}

export default App;
