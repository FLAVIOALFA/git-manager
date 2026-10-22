# Kraken Clone MVP (visor de historial) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** App de escritorio de solo lectura que muestra el historial de un repo Git como grafo de carriles con autores, sidebar de refs y detalle/diff de commits.

**Architecture:** Backend Rust (Tauri 2) ejecuta el binario `git`, parsea su salida y calcula el layout de carriles; el frontend React solo dibuja (lista virtualizada, una fila SVG por commit). Interfaz entre capas: comandos Tauri con JSON.

**Tech Stack:** Tauri 2, Rust (serde, thiserror, tempfile para tests), React 18 + TypeScript + Vite, Zustand, @tanstack/react-virtual, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-10-22-kraken-clone-design.md`

## Global Constraints

- Solo lectura: ningún comando ejecuta git de escritura (nada de checkout, commit, fetch, etc.).
- Acceso a Git únicamente vía el binario `git` (no `git2`, no `gix`).
- Avatares: iniciales con color determinista por email, sin llamadas de red.
- El layout de carriles se calcula en Rust; el frontend no calcula carriles.
- Paginación del grafo: páginas de 500 commits.
- Los comandos devuelven un error tipado: `NotARepo`, `GitNotFound`, `GitFailed{stderr}`.
- En Windows, todo proceso `git` se lanza con `CREATE_NO_WINDOW` (0x08000000) para evitar ventanas de consola.
- Tema oscuro tipo GitKraken; carriles con paleta rotativa de 8 colores.
- Toolchain: Rust stable MSVC, Node 22, git 2.37+. Gestor de paquetes: npm.

## Review Focus

- Repo vacío (sin commits): debe mostrar estado vacío, no error ni pantalla en blanco.
- HEAD desacoplado (detached): se muestra como "HEAD" en el grafo y no rompe el sidebar.
- Ruta del repo con espacios o caracteres no ASCII (`D:\mis repos\ñandú`): abre y lista igual.
- Mensajes con saltos de línea, comillas, emojis o vacíos: el parser no se desincroniza.
- Commit raíz y merges: `get_commit`/`get_diff` funcionan sin padre y contra el primer padre.
- Archivos binarios en un commit: el diff indica "binario" en vez de volcar bytes.
- Historial incompleto (clon superficial, padre ausente): el layout no entra en pánico.
- Repos con cientos de ramas (el tuyo tiene ~600 remotas): el sidebar y el grafo siguen fluidos.

---

## File Structure

```
kraken-clone/
├─ package.json, vite.config.ts, tsconfig.json, index.html
├─ src/
│  ├─ main.tsx, App.tsx, styles.css
│  ├─ api/{types.ts, git.ts}
│  ├─ store/useRepoStore.ts
│  └─ components/
│     ├─ Welcome.tsx
│     ├─ Sidebar/{Sidebar.tsx, refTree.ts}
│     ├─ Graph/{CommitGraph.tsx, GraphRow.tsx, laneGeometry.ts, Avatar.tsx, avatarColor.ts}
│     └─ Detail/{CommitDetail.tsx, DiffView.tsx}
└─ src-tauri/
   ├─ Cargo.toml, tauri.conf.json
   ├─ src/
   │  ├─ main.rs            (arranque; llama a kraken_lib::run)
   │  ├─ lib.rs             (módulos, registro de comandos, AppState)
   │  ├─ error.rs           (AppError)
   │  ├─ commands.rs        (capa fina de comandos Tauri)
   │  ├─ repo_store.rs      (repos recientes en JSON)
   │  ├─ git/{mod.rs, runner.rs, log.rs, refs.rs, show.rs, status.rs}
   │  └─ graph/{mod.rs, layout.rs, session.rs}
   └─ tests/{common/mod.rs, git_integration.rs}
```

Un archivo por responsabilidad: `runner` ejecuta, `log/refs/show/status` parsean, `layout` es puro (sin IO), `session` une proceso + layout.

---

### Task 1: Esqueleto Tauri + React que llama a un comando Rust

Demuestra que el stack compila y abre ventana antes de invertir en lo demás.

**Files:**
- Create: proyecto completo con `npm create tauri-app@latest` (plantilla React + TypeScript, identificador `dev.kraken.clone`, nombre del crate `kraken-clone`, lib `kraken_lib`), en la raíz `D:\works\kraken-clone` (conservando `docs/` y `.git`).
- Modify: `src-tauri/src/lib.rs` (comando `git_version`), `src/App.tsx`.
- Test: `src/App.test.tsx`, test Rust en `src-tauri/src/git/runner.rs`.

**Interfaces:**
- Produces: `#[tauri::command] fn git_version() -> Result<String, AppError>` (temporalmente `Result<String,String>` hasta la Task 2); frontend `invoke<string>('git_version')`.

- [ ] **Step 1: Generar el proyecto.** Ejecutar `npm create tauri-app@latest` en una carpeta temporal y mover su contenido a la raíz sin sobrescribir `docs/` ni `.git`. Añadir a `.gitignore`: `node_modules`, `dist`, `src-tauri/target`.
- [ ] **Step 2: Añadir dependencias de test.** `npm i -D vitest jsdom @testing-library/react @testing-library/jest-dom`; configurar `test: { environment: 'jsdom', setupFiles }` en `vite.config.ts` y el script `"test": "vitest run"`.
- [ ] **Step 3: Test frontend que falla** (`src/App.test.tsx`): con `invoke` mockeado devolviendo `"git version 2.37.1"`, renderizar `<App/>` y esperar `findByText(/git version 2\.37\.1/)`.
- [ ] **Step 4: Ejecutar** `npm test` → FAIL (App no llama a `git_version`).
- [ ] **Step 5: Implementar** `git_version` en Rust (ejecuta `git --version`, devuelve stdout recortado) y registrarlo en el `invoke_handler`; `App.tsx` lo invoca al montar y muestra el resultado.
- [ ] **Step 6: Ejecutar** `npm test` → PASS.
- [ ] **Step 7: Verificar el stack real.** `npm run tauri dev`. Expected: se abre una ventana nativa mostrando "git version 2.37.…". Si falla el enlazado, revisar Build Tools/SDK (ya instalados: Build Tools 2026, SDK 10.0.26100).
- [ ] **Step 8: Commit** `feat: scaffold tauri app with git_version command`.

---

### Task 2: AppError y runner de git

**Files:**
- Create: `src-tauri/src/error.rs`, `src-tauri/src/git/mod.rs`, `src-tauri/src/git/runner.rs`, `src-tauri/tests/common/mod.rs`, `src-tauri/tests/git_integration.rs`
- Modify: `src-tauri/Cargo.toml` (`thiserror`, `serde`, `tempfile` en dev-dependencies), `src-tauri/src/lib.rs`

**Interfaces:**
- Produces:
  - `enum AppError { NotARepo, GitNotFound, GitFailed { stderr: String } }` con `#[derive(Serialize, thiserror::Error)]` y `#[serde(tag = "code", content = "detail")]`.
  - `pub fn run_git(repo: &Path, args: &[&str]) -> Result<String, AppError>` (salida completa, stdout UTF‑8 con `from_utf8_lossy`).
  - `pub fn spawn_git(repo: &Path, args: &[&str]) -> Result<std::process::Child, AppError>` (stdout piped, para streaming).
  - `pub fn ensure_repo(path: &Path) -> Result<(), AppError>` (`git rev-parse --git-dir`; falla → `NotARepo`).
  - Test helper `TempRepo::new()`, `.git(&[..])`, `.commit(msg: &str) -> String` (devuelve sha; autor fijo vía `GIT_AUTHOR_NAME/EMAIL/DATE` y `GIT_COMMITTER_*`), `.path()`.
- Consumes: nada.

- [ ] **Step 1: Tests que fallan** en `git_integration.rs`: `ensure_repo` OK sobre `TempRepo`; `ensure_repo` sobre una carpeta sin `.git` → `AppError::NotARepo`; `run_git(path, &["no-such-cmd"])` → `GitFailed` con `stderr` no vacío; **ruta con espacios y `ñ`** (`TempRepo` en subcarpeta `mis repos/ñandú`) funciona.
- [ ] **Step 2:** `cargo test --manifest-path src-tauri/Cargo.toml` → FAIL (símbolos no definidos).
- [ ] **Step 3: Implementar** runner. En Windows usar `std::os::windows::process::CommandExt::creation_flags(0x08000000)`. Si `Command::spawn` da `ErrorKind::NotFound` → `GitNotFound`.
- [ ] **Step 4:** mismo comando → PASS.
- [ ] **Step 5: Commit** `feat: add AppError and git runner`.

---

### Task 3: Parser del log de commits

**Files:**
- Create: `src-tauri/src/git/log.rs`
- Test: unit tests en el mismo archivo + caso de integración en `tests/git_integration.rs`

**Interfaces:**
- Produces:
  - `struct Commit { sha: String, parents: Vec<String>, author_name: String, author_email: String, date: String /* ISO 8601 estricto */, subject: String }` (`Serialize`, `Clone`, `Debug`, `PartialEq`).
  - `pub const LOG_ARGS: &[&str] = &["log", "--all", "--topo-order", "-z", "--format=%H%x1f%P%x1f%an%x1f%ae%x1f%aI%x1f%s"];`
  - `pub fn parse_record(rec: &str) -> Option<Commit>` (separador de campos `\x1f`; `parents` vacío si `%P` está vacío).
  - `pub struct LogReader<R: BufRead>` con `fn next_commit(&mut self) -> Option<Commit>` (lee hasta `\0`).
- Consumes: `spawn_git` (Task 2).

- [ ] **Step 1: Tests que fallan:** `parse_record` con 0, 1 y 2 padres; asunto vacío; asunto con emoji y comillas; `LogReader` sobre un `Cursor` con 3 registros separados por `\0` devuelve 3 commits y luego `None`.
- [ ] **Step 2:** `cargo test` → FAIL.
- [ ] **Step 3: Implementar** con `read_until(b'\0')`; ignorar el `\n` inicial que `git log -z` puede dejar entre registros (`trim_start_matches('\n')`).
- [ ] **Step 4:** `cargo test` → PASS. Integración: repo con un commit de asunto `"línea\"con comillas 🚀"` → se parsea intacto.
- [ ] **Step 5: Commit** `feat: parse git log records`.

---

### Task 4: Algoritmo de carriles (puro)

**Files:**
- Create: `src-tauri/src/graph/mod.rs`, `src-tauri/src/graph/layout.rs`

**Interfaces:**
- Produces:
  - `struct LaneRef { lane: usize, color: usize }`
  - `struct GraphRow { sha: String, lane: usize, color: usize, incoming: Vec<LaneRef>, outgoing: Vec<LaneRef>, through: Vec<LaneRef>, is_merge: bool }`
    - `incoming`: líneas que llegan al nodo desde el borde superior (una por carril que esperaba este commit; incluye el propio carril del nodo si lo esperaba).
    - `outgoing`: líneas que salen del nodo al borde inferior (una por padre; el primer padre conserva el carril del nodo).
    - `through`: carriles que cruzan la fila en vertical sin tocar el nodo.
  - `pub const PALETTE_LEN: usize = 8;`
  - `struct LaneLayout` con `fn new() -> Self` y `fn push(&mut self, sha: &str, parents: &[String]) -> GraphRow`.
- Regla de color: carril nuevo toma `next_color % PALETTE_LEN` y lo conserva mientras vive; un padre adicional abre un carril nuevo con color nuevo; el primer padre hereda el color del nodo.

- [ ] **Step 1: Tests que fallan** (historiales sintéticos, hijos antes que padres):
  - lineal `A→B→C`: los tres en `lane 0`, mismo `color`, `through` vacío.
  - rama y merge: `M(A,B)`, `A(R)`, `B(R)`, `R`: `M.lane==0`, `M.outgoing.len()==2` (carriles 0 y 1, colores distintos), `M.is_merge`; fila `A` lane 0 con `through==[lane 1]`; fila `B` lane 1; fila `R` lane 0 con `incoming` de carriles 0 y 1.
  - octopus: `M(A,B,C)` → `outgoing.len()==3`.
  - dos raíces no relacionadas: segundo commit sin carril esperándolo abre carril nuevo; el commit raíz tiene `outgoing` vacío y su carril se libera.
  - padre ausente (clon superficial): `push` de un commit cuyo padre nunca llega no entra en pánico y el carril sigue abierto.
- [ ] **Step 2:** `cargo test graph::` → FAIL.
- [ ] **Step 3: Implementar** con `lanes: Vec<Option<(String /*sha esperado*/, usize /*color*/)>>`. Algoritmo: (1) carriles que esperan `sha` → `incoming`; el nodo va al más a la izquierda, los demás se liberan; si ninguno, ocupar el primer hueco libre (o añadir) con color nuevo. (2) padre 0 ocupa el carril del nodo; cada padre extra reutiliza un carril que ya lo espere o abre uno nuevo. (3) `through` = resto de carriles ocupados. Recortar `None` finales.
- [ ] **Step 4:** `cargo test graph::` → PASS.
- [ ] **Step 5: Commit** `feat: lane layout algorithm`.

---

### Task 5: Refs (ramas, tags, HEAD)

**Files:**
- Create: `src-tauri/src/git/refs.rs`
- Modify: `src-tauri/src/graph/layout.rs`/`graph/mod.rs` solo para el tipo de fila final (`GraphRowDto`, ver Task 7)

**Interfaces:**
- Produces:
  - `enum RefKind { Local, Remote, Tag }` (serde `lowercase`)
  - `struct RefInfo { name: String /* "main", "origin/main", "v1.0" */, kind: RefKind, sha: String, is_head: bool }`
  - `pub fn list_refs(repo: &Path) -> Result<Vec<RefInfo>, AppError>`: `git for-each-ref --format=%(refname)%1f%(objectname)%1f%(*objectname)%1f%(HEAD)` sobre `refs/heads`, `refs/remotes`, `refs/tags`; tags anotados usan `*objectname` como `sha`; se omite `refs/remotes/*/HEAD`.
  - `pub fn head_state(repo: &Path) -> Result<HeadState, AppError>` con `HeadState { branch: Option<String>, sha: Option<String> }` (`branch: None` si detached; `sha: None` si repo vacío).
  - `pub fn parse_refs(output: &str) -> Vec<RefInfo>` (pura, testeable).
- Consumes: `run_git`.

- [ ] **Step 1: Tests que fallan:** `parse_refs` con una línea por tipo; tag anotado resuelve al commit; `refs/remotes/origin/HEAD` omitido; integración: repo con rama, tag ligero y tag anotado → 3 refs con `sha` igual al commit; **repo vacío** → `list_refs` devuelve `[]` y `head_state.sha == None`; **detached** (`git checkout --detach`) → `branch == None`.
- [ ] **Step 2:** `cargo test refs` → FAIL.
- [ ] **Step 3: Implementar** según las firmas.
- [ ] **Step 4:** `cargo test refs` → PASS.
- [ ] **Step 5: Commit** `feat: list refs and head state`.

---

### Task 6: Repos recientes, estado del working tree y `open_repo`

**Files:**
- Create: `src-tauri/src/repo_store.rs`, `src-tauri/src/git/status.rs`, `src-tauri/src/commands.rs`
- Modify: `src-tauri/src/lib.rs` (`AppState`, registro de comandos), `Cargo.toml` (`tauri-plugin-dialog` para elegir carpeta)

**Interfaces:**
- Produces:
  - `struct RecentRepos` con `fn load(dir: &Path) -> Self`, `fn add(&mut self, path: &str)` (máx. 10, sin duplicados, el más reciente primero), `fn save(&self) -> io::Result<()>`, `fn list(&self) -> &[String]`; archivo `recent_repos.json` en el directorio de datos de la app.
  - `pub fn working_tree_status(repo: &Path) -> Result<WorkingStatus, AppError>`; `WorkingStatus { modified: usize, added: usize, deleted: usize }` desde `git status --porcelain=v1 -z`.
  - Comandos: `open_repo(path: String) -> Result<RepoInfo, AppError>` con `RepoInfo { path: String, name: String, head: HeadState }`; `list_recent_repos() -> Vec<String>`; `get_status() -> Result<WorkingStatus, AppError>`; `get_refs() -> Result<Vec<RefInfo>, AppError>`.
  - `AppState { repo: Mutex<Option<ActiveRepo>>, recent: Mutex<RecentRepos> }`, con `ActiveRepo { path: PathBuf, graph: Option<GraphSession> }` (la sesión se define en la Task 7).
- Consumes: `ensure_repo`, `head_state`, `list_refs`.

- [ ] **Step 1: Tests que fallan:** `RecentRepos` (añadir 12 → quedan 10; re-añadir mueve al frente; guardar y recargar conserva el orden); `working_tree_status` en un repo con un archivo nuevo y otro modificado; `open_repo` sobre carpeta sin repo → `NotARepo`.
- [ ] **Step 2:** `cargo test` → FAIL.
- [ ] **Step 3: Implementar.** `open_repo` valida con `ensure_repo`, reemplaza el repo activo (descarta la sesión de grafo anterior) y actualiza recientes.
- [ ] **Step 4:** `cargo test` → PASS.
- [ ] **Step 5: Commit** `feat: open repo, recents and status`.

---

### Task 7: `get_graph` paginado con sesión de streaming

Refina la spec: en lugar de eventos, el grafo se pide por páginas (`get_graph(offset, limit)`) sobre una sesión que mantiene el proceso `git log` abierto y el estado de carriles; así la primera página aparece de inmediato y el layout es incremental sin recalcular.

**Files:**
- Create: `src-tauri/src/graph/session.rs`
- Modify: `src-tauri/src/commands.rs`, `src-tauri/src/lib.rs`

**Interfaces:**
- Produces:
  - `struct GraphRowDto { commit: Commit, row: GraphRow, refs: Vec<RefInfo> }` (Serialize).
  - `struct GraphPage { rows: Vec<GraphRowDto>, next_offset: usize, done: bool }`.
  - `struct GraphSession` con `fn start(repo: &Path, refs: Vec<RefInfo>) -> Result<Self, AppError>` y `fn next_page(&mut self, limit: usize) -> GraphPage`; `Drop` mata el proceso hijo.
  - Comando `get_graph(offset: usize, limit: usize) -> Result<GraphPage, AppError>`: `offset == 0` reinicia la sesión; `offset == filas ya emitidas` continúa; otro valor → `GitFailed{stderr:"offset inválido"}`.
  - Los `refs` de cada fila son los que apuntan a su `sha`; el ref con `is_head` se marca.
- Consumes: `spawn_git`, `LogReader`, `LaneLayout`, `list_refs`.

- [ ] **Step 1: Tests que fallan** (integración): repo con rama y merge de 5 commits → `next_page(2)` devuelve 2 filas y `done == false`; páginas sucesivas suman 5 y la última tiene `done == true`; la fila del commit con `main` incluye ese ref con `is_head == true`; **repo vacío** → `done == true` y `rows` vacío; reiniciar con `offset 0` tras consumir devuelve de nuevo desde el inicio; soltar la sesión termina el proceso git (no queda hijo vivo).
- [ ] **Step 2:** `cargo test session` → FAIL.
- [ ] **Step 3: Implementar.** El proceso se lanza con `LOG_ARGS`; si git termina con error, se propaga `GitFailed` en `next_page` cuando no se produjo ninguna fila (repo vacío: `git log --all` sin commits devuelve vacío, no es error).
- [ ] **Step 4:** `cargo test` → PASS.
- [ ] **Step 5: Commit** `feat: paginated graph session`.

---

### Task 8: Detalle de commit y diff

**Files:**
- Create: `src-tauri/src/git/show.rs`
- Modify: `src-tauri/src/commands.rs`, `src-tauri/src/lib.rs`

**Interfaces:**
- Produces:
  - `struct FileChange { path: String, old_path: Option<String>, status: char /* A,M,D,R */, additions: Option<usize>, deletions: Option<usize> /* None si binario */ }`
  - `struct CommitDetail { commit: Commit, body: String, files: Vec<FileChange> }`
  - `struct FileDiff { binary: bool, text: String }`
  - Comandos: `get_commit(sha: String) -> Result<CommitDetail, AppError>` (usa `git show --first-parent -M --format=%b --numstat --name-status -z <sha>` o equivalente; para el **commit raíz** usar `--root`), `get_diff(sha: String, path: String) -> Result<FileDiff, AppError>` (`git show --first-parent -M --format= --patch <sha> -- <path>`; binario si `numstat` da `-`).
  - Validar `sha` con `^[0-9a-f]{7,40}$` antes de pasarlo a git.
- Consumes: `run_git`, `parse_record`.

- [ ] **Step 1: Tests que fallan** (integración): commit con archivo nuevo, modificado y renombrado → `files` con estados A/M/R y conteos correctos; **commit raíz** devuelve sus archivos como A; **merge** se compara contra el primer padre; archivo binario (bytes `\0`) → `FileDiff.binary == true` y `text` vacío; `sha` con caracteres inválidos (`"; rm -rf"`) → error sin ejecutar git; diff de un archivo con CRLF conserva `\r`.
- [ ] **Step 2:** `cargo test show` → FAIL.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4:** `cargo test` → PASS.
- [ ] **Step 5: Commit** `feat: commit detail and file diff`.

---

### Task 9: Capa de API del frontend, store y Sidebar

**Files:**
- Create: `src/api/types.ts`, `src/api/git.ts`, `src/store/useRepoStore.ts`, `src/components/Sidebar/refTree.ts`, `src/components/Sidebar/Sidebar.tsx`, `src/components/Welcome.tsx`
- Modify: `src/App.tsx`, `src/styles.css`
- Test: `src/components/Sidebar/refTree.test.ts`, `src/components/Sidebar/Sidebar.test.tsx`

**Interfaces:**
- Produces:
  - `types.ts`: tipos TypeScript espejo de los DTO de Rust (`Commit`, `GraphRow`, `LaneRef`, `RefInfo`, `GraphRowDto`, `GraphPage`, `CommitDetail`, `FileChange`, `FileDiff`, `RepoInfo`, `WorkingStatus`, `AppError`).
  - `git.ts`: `openRepo(path)`, `listRecentRepos()`, `getRefs()`, `getGraph(offset, limit)`, `getCommit(sha)`, `getDiff(sha, path)`, `getStatus()`, `pickFolder()`; cada una envuelve `invoke` y lanza `AppError` tipado.
  - `refTree.ts`: `buildRefTree(refs: RefInfo[]): RefNode[]` con `RefNode { label: string, fullName?: string, sha?: string, kind?: RefKind, isHead?: boolean, children: RefNode[] }` (agrupa por `/`: `pack/RB2-…` → carpeta `pack`; los remotos se agrupan primero por nombre del remoto) y `filterRefTree(nodes, query): RefNode[]` (insensible a mayúsculas; conserva ancestros de coincidencias).
  - `useRepoStore`: `{ repo, refs, rows, done, selectedSha, filter, error, openRepo(path), loadMore(), select(sha), setFilter(q), jumpToRef(name) }`.
  - `Sidebar`: secciones LOCAL / REMOTE / TAGS con contadores, árbol plegable, buscador; clic en una rama llama `jumpToRef`.
- Consumes: comandos de las Tasks 5–8.

- [ ] **Step 1: Tests que fallan:** `buildRefTree` agrupa `pack/RB2-1`, `pack/RB2-2` y `main` en una carpeta `pack` con 2 hijos y una hoja `main`; remotos `origin/alw/x` → `origin > alw > x`; `filterRefTree(…, "rb2")` conserva `pack` y sus coincidencias; `Sidebar` con `getRefs` mockeado muestra los contadores y marca la rama HEAD con ✓.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3: Implementar** los archivos. `Welcome` muestra "Abrir repositorio" (selector del sistema) y la lista de recientes. Errores del store se muestran con mensajes legibles (`NotARepo` → "La carpeta no es un repositorio Git", `GitNotFound` → instrucciones de instalación).
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5: Commit** `feat: api layer, store and sidebar`.

---

### Task 10: Grafo de commits (lista virtualizada con SVG)

**Files:**
- Create: `src/components/Graph/{CommitGraph.tsx, GraphRow.tsx, laneGeometry.ts, Avatar.tsx, avatarColor.ts}`
- Modify: `src/App.tsx`
- Test: `src/components/Graph/laneGeometry.test.ts`, `src/components/Graph/avatarColor.test.ts`, `src/components/Graph/GraphRow.test.tsx`

**Interfaces:**
- Produces:
  - `avatarColor(email: string): string` (hash determinista → HSL; mismo email → mismo color, minúsculas/espacios normalizados) y `initials(name: string): string` (hasta 2 letras; vacío → `"?"`).
  - `laneGeometry.ts`: constantes `ROW_HEIGHT = 28`, `LANE_WIDTH = 18`, `laneX(lane: number): number`, `paletteColor(index: number): string`, `rowPaths(row: GraphRow): { d: string, color: string }[]` (tramos verticales para `through`, curvas desde `incoming` hacia el nodo y desde el nodo hacia `outgoing`).
  - `CommitGraph`: virtualizado con `@tanstack/react-virtual`; al llegar cerca del final llama `loadMore()`; filas con etiquetas de ref a la izquierda, nodo con avatar, mensaje, autor y fecha relativa; fila seleccionada resaltada; merge dibujado con nodo distinto; estado vacío "Este repositorio aún no tiene commits".
- Consumes: `useRepoStore` (`rows`, `done`, `loadMore`, `selectedSha`, `select`).

- [ ] **Step 1: Tests que fallan:** `avatarColor` es determinista y normaliza; `initials("Ana López")=="AL"`, `initials("")=="?"`; `rowPaths` de una fila lineal produce un solo tramo vertical en `laneX(0)`; de una fila merge produce un tramo por cada `outgoing`; `GraphRow` renderiza el asunto, las iniciales y las etiquetas de ref; una fila con `refs` vacío no deja hueco roto.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3: Implementar.** Una `<svg>` por fila con ancho `(maxLane+1)*LANE_WIDTH`; el ancho de la columna del grafo se fija con el máximo de carril visto hasta el momento.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5: Verificación visual.** `npm run tauri dev`, abrir un repo real (p. ej. `D:\works\lainco\pims`) y comprobar carriles, colores, avatares y scroll fluido con miles de commits.
- [ ] **Step 6: Commit** `feat: virtualized commit graph`.

---

### Task 11: Panel de detalle y diff

**Files:**
- Create: `src/components/Detail/{CommitDetail.tsx, DiffView.tsx}`
- Modify: `src/App.tsx`, `src/store/useRepoStore.ts` (carga de detalle al seleccionar)
- Test: `src/components/Detail/DiffView.test.tsx`, `src/components/Detail/CommitDetail.test.tsx`

**Interfaces:**
- Produces:
  - `CommitDetail`: autor con avatar, fecha completa, sha corto copiable, mensaje (asunto + cuerpo), lista de archivos con estado (A/M/D/R) y `+n −m`; clic en un archivo abre `DiffView`.
  - `DiffView({ diff: FileDiff })`: coloreado por línea (`+` verde, `-` rojo, `@@` azul), números preservados, "Archivo binario" cuando `binary`, desplazamiento horizontal sin romper el layout.
- Consumes: `getCommit`, `getDiff`.

- [ ] **Step 1: Tests que fallan:** `DiffView` aplica clases distintas a `+`, `-` y `@@`; con `binary: true` muestra "Archivo binario" y no el texto; `CommitDetail` lista los archivos con su estado y conteos, y muestra "—" cuando `additions` es `null` (binario); mensaje con varias líneas se conserva.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5: Commit** `feat: commit detail and diff view`.

---

### Task 12: Integración final, errores y verificación manual

**Files:**
- Modify: `src/App.tsx`, `src/styles.css`, `src-tauri/tauri.conf.json` (título, tamaño mínimo 900×600, permisos del diálogo)

**Interfaces:**
- Consumes: todo lo anterior.

- [ ] **Step 1:** Layout de tres zonas (sidebar fijo y redimensionable, grafo central, detalle a la derecha o inferior); cabecera con nombre del repo, rama actual y contador del working tree (`get_status`).
- [ ] **Step 2:** Pantalla guiada si `GitNotFound`; mensaje y retorno a `Welcome` si `NotARepo`; cambiar de repo cancela la sesión anterior.
- [ ] **Step 3: Ejecutar todo:** `cargo test --manifest-path src-tauri/Cargo.toml` y `npm test`. Expected: todo en verde.
- [ ] **Step 4: Verificación manual contra los criterios de la spec**, con un repo real grande (~miles de commits y cientos de ramas):
  - Carriles, colores y avatares coherentes con GitKraken.
  - Scroll fluido y carga incremental.
  - Sidebar agrupado por carpetas con búsqueda; clic en rama salta al commit.
  - Detalle y diff de un commit normal, un merge, un commit raíz y uno con binarios.
  - Repo vacío, repo con HEAD desacoplado y ruta con espacios/`ñ`.
- [ ] **Step 5: Build de producción:** `npm run tauri build` → genera instalador en `src-tauri/target/release/bundle`.
- [ ] **Step 6: Commit** `feat: integrate layout and error handling`.
