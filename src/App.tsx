import Sidebar from "./components/Sidebar/Sidebar";
import Welcome from "./components/Welcome";
import { useRepoStore } from "./store/useRepoStore";

function App() {
  const repo = useRepoStore((s) => s.repo);
  const rows = useRepoStore((s) => s.rows.length);
  const error = useRepoStore((s) => s.error);

  if (!repo) return <Welcome />;

  return (
    <div className="layout">
      <Sidebar />
      <main className="main-area">
        <h2>{repo.name}</h2>
        <p>{rows} commits cargados</p>
        {error && <p role="alert" className="error">{error}</p>}
      </main>
    </div>
  );
}

export default App;
