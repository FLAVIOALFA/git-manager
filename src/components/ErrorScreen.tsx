import { useRepoStore } from "../store/useRepoStore";

export default function GitNotFoundScreen() {
  const retry = useRepoStore((s) => s.retry);
  return (
    <main className="error-screen">
      <h1>No se encontró Git</h1>
      <p>Kraken Clone necesita Git instalado para leer el historial de tus repositorios.</p>
      <ol>
        <li>
          Descarga e instala Git desde <strong>https://git-scm.com</strong>.
        </li>
        <li>Asegúrate de que <code>git</code> esté disponible en el PATH.</li>
        <li>Reinicia la aplicación si el problema persiste.</li>
      </ol>
      <button className="primary" onClick={() => void retry()}>
        Reintentar
      </button>
    </main>
  );
}
