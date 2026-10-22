# Kraken Clone — Diseño del MVP (visor de historial)

## Objetivo
App de escritorio, inspirada en GitKraken, para un proyecto propio. Lo que importa es la simpleza de la UI y poder ver de un vistazo **quién hizo qué y cuándo** en un repositorio. El MVP es un **visor de historial de solo lectura**.

## Decisiones acordadas
| Tema | Decisión |
|---|---|
| Plataforma | App de escritorio |
| Stack | Tauri (Rust) + React + TypeScript (Vite) |
| Acceso a Git | Ejecutar el binario `git` desde Rust y parsear su salida |
| Alcance MVP | Solo lectura: grafo, sidebar de refs, detalle de commit y diff |
| Avatares | Iniciales con color determinista por email, sin red (Gravatar queda como opción posterior) |
| Ubicación | `D:\works\kraken-clone` |

## Fuera de alcance del MVP
Escritura (stage, commit, checkout, push/pull), merge y resolución de conflictos, rebase, stash, submódulos, PRs e issues de GitHub. La arquitectura los admite después como nuevos comandos y paneles.

## Arquitectura
Dos capas con una interfaz estrecha de comandos Tauri (JSON):

- **Frontend (React + TS)**: `Sidebar`, `CommitGraph`, `CommitDetail`/`DiffView`. Estado en Zustand. Acceso al backend solo mediante `api/git.ts` (`invoke`).
- **Backend (Rust)**:
  - `commands/`: capa fina que valida y delega.
  - `git/runner`: ejecuta `git` con streaming y cancelación.
  - `git/parse`: convierte la salida de log, refs y diff en structs.
  - `graph/`: asigna carriles y colores.
  - `repo_store`: repos recientes en un JSON local.

**Decisión clave:** el layout del grafo se calcula en Rust. El frontend solo dibuja, y virtualiza la lista para pintar únicamente las filas visibles.

## Comandos del MVP
- `open_repo(path)`, `list_recent_repos()`
- `get_refs()`: ramas locales y remotas agrupadas por carpeta, tags y HEAD
- `get_graph(offset, limit)`: commits paginados con layout
- `get_commit(sha)`: metadatos, archivos cambiados y estadísticas
- `get_diff(sha, path)`: diff de un archivo
- Estado del working tree (rama actual, contador de archivos modificados), solo lectura

## UI
- **Sidebar**: Local / Remote / Tags, árbol por carpetas (`pack/…`, `fix/…`) y buscador.
- **Grafo**: etiquetas de rama a la izquierda, carriles de colores, avatar circular por autor, mensaje y autor/fecha. Merges y HEAD se destacan.
- **Detalle**: al seleccionar un commit se muestran autor, fecha, mensaje completo, archivos y diff.
- Clic en una rama del sidebar: el grafo salta a su commit y lo resalta.

## Flujo de datos
- `git log --all --topo-order -z` con campos separados por `\x1f` (sha, padres, autor, email, fecha, refs, asunto).
- Rust mantiene una sesión con el proceso `git log` abierto y el estado de carriles. El frontend pide páginas de 500 commits con `get_graph(offset, limit)`, así que la primera página se pinta de inmediato y no hace falta un canal de eventos.
- El layout es incremental: el estado de carriles pasa de una página a la siguiente sin recalcular. Soltar la sesión (cambiar de repo u `offset 0`) mata el proceso.

## Algoritmo de carriles
Se mantiene una lista de carriles activos; cada uno espera un sha (el padre pendiente). Para cada commit en orden topológico:
1. Si algún carril lo espera, se coloca en el más a la izquierda. Los demás carriles que lo esperaban se cierran con una línea de unión.
2. Si ninguno lo espera, abre un carril nuevo (punta de rama).
3. El primer padre continúa en el mismo carril. Cada padre adicional abre o reutiliza un carril.
4. Cada carril tiene un color estable, tomado de una paleta rotativa, mientras vive.

Salida por fila: `{sha, lane, color, segments: [{from, to, color}], isMerge, refs[]}`.

## Errores
- `git` no encontrado: pantalla guiada.
- La carpeta no es un repo: mensaje claro y vuelta a recientes.
- Repos enormes: el streaming se cancela al cerrar o cambiar de repo.
- Los comandos devuelven un error tipado (`NotARepo`, `GitNotFound`, `GitFailed{stderr}`) que la UI traduce a mensajes legibles.

## Pruebas
- Rust, unitarias: parser y algoritmo de carriles con historiales sintéticos (lineal, ramas, merge, octopus, historias sin relación).
- Rust, integración: repos temporales creados con `git init`, verificando el resultado de extremo a extremo.
- Frontend (Vitest): árbol del sidebar y render de una fila del grafo.
- Manual: abrir un repo real (por ejemplo `pims`) y comparar con GitKraken.

## Prerrequisitos de entorno
- Rust no está instalado: requiere `rustup` y, en Windows, las Build Tools de MSVC. WebView2 viene con Windows 11.
- Ya disponibles: Node 22, git 2.37 y un gestor de paquetes (v7.23).

## Criterios de éxito
- Abrir un repo real y ver el grafo con carriles, colores y avatares coherentes con GitKraken.
- Scroll fluido con miles de commits.
- Sidebar con ramas locales y remotas agrupadas por carpeta, con búsqueda.
- Detalle y diff de cualquier commit.
