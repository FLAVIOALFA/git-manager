# Garbor

Cliente Git de escritorio moderno, rápido y nativo, construido con **Tauri v2**, **Rust** y **React 19**.

![Tauri](https://img.shields.io/badge/Tauri-2.x-24C8DB?logo=tauri&logoColor=white)
![Rust](https://img.shields.io/badge/Rust-Edition_2024-000000?logo=rust&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-6-3178C6?logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)

**Garbor** combina un grafo de commits virtualizado de alto rendimiento con flujos completos de staging por *hunks*, resolución de conflictos 3-way, soporte multi-cuenta con llavero nativo del sistema, Pull Requests integrados y generación de mensajes de commit asistida por IA.

---

## Características principales

### Grafo de commits virtualizado e interactivo
- **Layout de carriles (*lanes*) calculado en Rust** con paginación por sesión (`get_graph`) y renderizado virtualizado mediante `@tanstack/react-virtual`.
- Resaltado visual de ramas, avatares por autor, etiquetas de referencias (*ref pills*) para ramas locales, remotas, tags y `HEAD` *detached*.
- Tooltips detallados y menú contextual por commit (checkout, crear rama, crear tag, cherry-pick, revert, reset).

### Working Tree (Panel WIP) y Visor de Diffs
- Árbol de archivos para cambios *unstaged*, *staged* y *untracked*.
- **Staging y descarte granular**: por archivo completo o por *hunk* individual (`apply_hunk` / `discard_hunk`).
- Soporte para `--amend` con recuperación automática del último mensaje de commit.
- Visor de diffs con resaltado de sintaxis (`highlight.js`) y vista *overlay* ampliada.

### Operaciones Git completas + Undo / Redo
- Gestión de ramas: checkout (locales y remotas), crear, renombrar y eliminar.
- Sincronización remota: `fetch`, `pull` (con opción `--rebase`), `push` (con `--force-with-lease`) y **auto-fetch configurable**.
- Gestión de `stash` (save, pop, apply, drop), `reset` (`soft`, `mixed`, `hard`), `cherry-pick`, `revert` y tags.
- Historial integrado de **Undo / Redo** para deshacer y rehacer acciones.

### Merge / Rebase por Drag & Drop y Resolución de Conflictos
- Arrastrá ramas directamente sobre el grafo para iniciar operaciones de **merge** o **rebase**.
- Detección automática del estado de conflicto y **resolvedor de conflictos** integrado por archivo (tanto texto como archivos binarios eligiendo `ours` / `theirs`).
- Acciones dedicadas para completar o abortar merges en curso.

### Multi-Cuenta, Proveedores Remotos y Clonado
- Soporte para **múltiples cuentas**:
  - **GitHub** mediante OAuth Device Flow, Personal Access Token (PAT) o importación directa desde `gh` CLI.
  - **Cuentas genéricas/locales** con alias, color identificador, identidad Git (`user.name` / `user.email`) y clave SSH seleccionable.
- Asociación de cuenta por repositorio y sincronización directa con el `git config` local.
- Almacenamiento seguro de tokens y credenciales en el **llavero nativo del sistema operativo** (`keyring`).
- Explorador de repositorios remotos y modal de clonado con protocolo y directorio por defecto configurables.

### Pull Requests integrados
- Detección automática del proveedor remoto (**GitHub**, **GitLab**, **Bitbucket**).
- Carga automática de plantillas de PR existentes en el repositorio.
- Listado y creación de Pull Requests directamente desde la aplicación.

### Generación de mensajes de commit con IA
- Proveedores soportados: **OpenAI**, **Google Gemini**, **Anthropic**, **Ollama** (modelos locales) y cualquier endpoint **OpenAI-compatible**.
- Configuración de modelo, estilo de commit (por defecto *Conventional Commits*), idioma e instrucciones personalizadas.
- Prueba de conexión desde ajustes y almacenamiento seguro de API keys en el llavero del sistema o vía variables de entorno.

### Interfaz adaptable
- Paneles laterales redimensionables con persistencia automática en `localStorage` (doble clic en el separador para restablecer).
- Lista de repositorios recientes y restauración automática de la última sesión.

---

## Stack tecnológico

| Capa | Tecnologías |
| :--- | :--- |
| **Frontend** | React 19, TypeScript 6, Vite 8, Zustand 5, `@tanstack/react-virtual`, `highlight.js` |
| **Backend / Desktop** | Tauri v2, Rust (Edition 2024), `tauri-plugin-dialog`, `keyring`, `serde`, `thiserror` |
| **Testing** | Vitest 5, Testing Library (`@testing-library/react`, `jsdom`), `cargo test` (`tempfile`) |

---

## Arquitectura

```mermaid
flowchart LR
    UI["Frontend\nReact 19 + Zustand + Virtualized Graph"]
    IPC["Tauri IPC\n(invoke)"]
    BE["Backend Rust\nsrc-tauri/src"]
    GIT["Git CLI"]
    KR["OS Keyring"]
    PROV["GitHub / GitLab / Bitbucket"]
    AI["OpenAI / Gemini / Anthropic / Ollama"]

    UI <--> IPC <--> BE
    BE --> GIT
    BE --> KR
    BE --> PROV
    BE --> AI
```

### Estructura del proyecto

```text
.
├── src/                        # Frontend React + TypeScript
│   ├── api/                    # Cliente tipado de comandos Tauri (git.ts, types.ts)
│   ├── store/                  # Estado global con Zustand (useRepoStore.ts)
│   └── components/
│       ├── Graph/              # Grafo virtualizado, lanes, ref pills, menús y drag & drop
│       ├── Detail/             # CommitDetail, WipPanel, DiffView, DiffOverlay, syntax highlight
│       ├── Merge/              # BranchDropMenu y ConflictResolver
│       ├── Sidebar/            # Árbol de ramas, remotos, tags y stashes
│       ├── Providers/          # Clonado de repositorios remotos
│       ├── PullRequests/       # Creación y listado de Pull Requests
│       └── Settings/           # Configuración de cuentas, proveedores e IA
├── src-tauri/                  # Backend nativo en Rust (Tauri v2)
│   └── src/
│       ├── commands.rs         # Handlers IPC expuestos al frontend
│       ├── git/                # Runner de Git, log, status, stage, merge, conflicts, ops, PRs
│       ├── graph/              # Algoritmo de layout de carriles y sesión paginada
│       ├── providers/          # GitHub, multi-cuenta, clonado, HTTP y keyring
│       ├── ai/                 # Cliente IA, configuración y extracción de diffs
│       └── repo_store.rs       # Persistencia de repositorios recientes
└── docs/                       # Especificaciones de diseño y planes de implementación
```

---

## Requisitos previos

- **Git** instalado y disponible en el `PATH`.
- **Node.js** (v18+ recomendado) y `npm`.
- **Rust** con soporte para **Edition 2024** (`rustc >= 1.85`) y los prerrequisitos de plataforma de [Tauri v2](https://v2.tauri.app/start/prerequisites/) (en Windows: WebView2 y Visual Studio C++ Build Tools).
- *(Opcional)* **GitHub CLI (`gh`)** si deseás importar tu autenticación de GitHub directamente.
- *(Opcional)* **Ollama** si querés generar mensajes de commit con modelos locales.

---

## Instalación y desarrollo

1. **Clonar el repositorio e instalar dependencias:**

```bash
git clone https://github.com/FLAVIOALFA/git-manager.git
cd git-manager
npm install
```

2. **Ejecutar en modo desarrollo (Tauri + Vite con hot-reload en `http://localhost:1420`):**

```bash
npm run tauri dev
```

3. **Otros scripts útiles:**

```bash
# Levantar solo el servidor de desarrollo frontend (Vite)
npm run dev

# Verificar tipos TypeScript y compilar bundle frontend
npm run build

# Compilar y empaquetar la aplicación de escritorio para producción
npm run tauri build
```

---

## Tests y verificación

```bash
# Ejecutar suite de tests del frontend (Vitest)
npm test

# Ejecutar suite de tests del backend Rust
cargo test --manifest-path src-tauri/Cargo.toml
```

---

## Configuración y variables de entorno

Tanto los tokens de proveedores como las API keys de IA pueden configurarse desde la interfaz de **Ajustes** (almacenándose de forma segura en el llavero nativo del SO). Como alternativa, Garbor reconoce las siguientes variables de entorno opcionales:

| Variable | Uso |
| :--- | :--- |
| `KRAKEN_GITHUB_CLIENT_ID` | Client ID opcional para iniciar GitHub OAuth Device Flow |
| `OPENAI_API_KEY` | API key para OpenAI o endpoints `openai_compatible` |
| `GEMINI_API_KEY` / `GOOGLE_API_KEY` | API key para Google Gemini |
| `ANTHROPIC_API_KEY` | API key para Anthropic Claude |

---

## Notas de plataforma

- La crate `keyring` está configurada actualmente con la feature `windows-native` en [src-tauri/Cargo.toml](src-tauri/Cargo.toml), ofreciendo integración nativa con el Administrador de Credenciales de Windows.

---

## Documentación interna

- [Diseño inicial de arquitectura](docs/superpowers/specs/2026-10-22-kraken-clone-design.md)
- [Rediseño del grafo de commits](docs/superpowers/specs/2026-12-03-commit-graph-redesign-design.md)
- [Plan del MVP](docs/superpowers/plans/2026-10-22-kraken-clone-mvp.md)
