import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

function App() {
  const [version, setVersion] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    invoke<string>("git_version")
      .then(setVersion)
      .catch((e) => setError(String(e)));
  }, []);

  return (
    <main className="container">
      <h1>Kraken Clone</h1>
      {error ? <p role="alert">{error}</p> : <p>{version}</p>}
    </main>
  );
}

export default App;
