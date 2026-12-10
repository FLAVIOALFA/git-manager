import { useRepoStore } from "../store/useRepoStore";

export default function GitNotFoundScreen() {
  const retry = useRepoStore((s) => s.retry);
  return (
    <main className="error-screen">
      <h1>Git Not Found</h1>
      <p>Kraken Clone requires Git to be installed to inspect and manage your repositories.</p>
      <ol>
        <li>
          Download and install Git from <strong>https://git-scm.com</strong>.
        </li>
        <li>
          Make sure <code>git</code> is available on your PATH.
        </li>
        <li>Restart the application if the problem persists.</li>
      </ol>
      <button className="primary" onClick={() => void retry()}>
        Retry
      </button>
    </main>
  );
}
