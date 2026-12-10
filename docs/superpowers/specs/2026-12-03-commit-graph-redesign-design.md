# Commit Graph — Rediseño UI/UX (Iteración 1)

**Fecha:** 2026-12-03  
**Estado:** Diseño aprobado (Iteración 1 cerrada)  
**Alcance:** Pantalla de Commit Graph (`src/components/Graph/` y tokens relacionados en `src/styles.css`)

---

## 1. Intención y Por Qué

La vista actual del Commit Graph en `kraken-clone` cumple funcionalmente con las 5 columnas estilo GitKraken (`BRANCH / TAG`, `GRAPH`, `COMMIT MESSAGE`, `AUTHOR`, `DATE`), pero se percibe visualmente tosca y fechada: trazos gruesos, tipografía chica, íconos Unicode poco claros, textos recortados sin hover enriquecido, columnas rígidas no ajustables e inputs/prompts básicos.

Esta primera iteración define un lenguaje visual **elegante, fino y legible** validado en un prototipo interactivo, que además sienta las bases de tokens (inputs, popovers, tooltips, iconografía duotone) para replicar después al resto de la aplicación.

---

## 2. Objetivos, No-Objetivos y Anti-Objetivos

### Objetivos
- **Trazos finos y precisos:** líneas de carriles y curvas Bézier suaves de `1.5px`.
- **Lectura cómoda:** densidad fija de `38px` por fila, tipografía más grande y jerarquía clara.
- **Iconografía SVG duotone nítida:** reemplazar todos los glifos Unicode (`✓`, `☁`, `🏷`, `✎`, `⚠`) por íconos vectoriales propios.
- **Rama activa (`HEAD`) protagonista:** chip más grande (`28px` de alto) con efecto neon cian, fila resaltada y resplandor en conector y nodo.
- **Burbujas de usuario claras e interactivas:** nodos de avatar más grandes (`23px` / `24px` HEAD), iniciales centradas ópticamente y tooltip de usuario al hacer hover.
- **Indicador `// WIP` vivo:** animación de pulso (anillo expansivo + latido sutil en el núcleo, respetando `prefers-reduced-motion`).
- **Columnas redimensionables:** divisores siempre visibles de forma sutil en el header, guía vertical al arrastrar, doble click para resetear y persistencia de anchos.
- **Tooltips flotantes modernos:** capa fija tipo vidrio oscuro en textos recortados (pills, commits, autor, fecha) y burbujas de avatar.
- **Inputs y popovers modernos:** barra de búsqueda (`Ctrl+K`) + filtros rápidos + selector de autor, y popover inline para **Crear nueva rama** (reemplazando `window.prompt`).

### No-Objetivos (fuera de esta iteración)
- Rediseñar el Sidebar izquierdo, la toolbar superior o el panel derecho de detalle/diff (adoptarán los mismos tokens en una iteración posterior).
- Cambiar el modelo de datos de Git/Tauri en `src-tauri` o la paginación del store.

### Anti-Objetivos
- Perder fluidez con la virtualización de `@tanstack/react-virtual`.
- Recortar tooltips o popovers por `overflow: hidden` en las filas virtualizadas.
- Agregar dependencias de UI pesadas que dupliquen o choquen con `src/styles.css`.

---

## 3. Enfoques Evaluados

### Enfoque A (Seleccionado) — CSS nativo + componentes React livianos sin dependencias nuevas
- **Descripción:** Actualizar `laneGeometry.ts`, `CommitGraph.tsx`, `GraphRow.tsx` y `styles.css`, sumando piezas pequeñas y enfocadas en `src/components/Graph/` (`GraphIcons.tsx`, `GraphTooltip.tsx`, `CreateBranchPopover.tsx`) y estado de anchos de columna persistido en `localStorage`.
- **Trade-offs:** Cero dependencias nuevas, 100% compatible con Vitest/Testing Library y control total sobre los íconos duotone, el neon de HEAD y la geometría SVG.

### Enfoque B (Descartado) — Radix UI + `lucide-react`
- **Descripción:** Incorporar primitivas de Radix para Tooltip/Popover/ContextMenu e íconos de Lucide.
- **Por qué no:** Suma varias dependencias nuevas al proyecto y Lucide solo provee trazos *outline*, por lo que igualmente requeriría íconos custom para el acabado duotone elegido.

---

## 4. Especificación UI/UX Aprobada

### 4.1 Geometría y Densidad (`laneGeometry.ts`)
- `ROW_HEIGHT = 38`
- `LANE_WIDTH = 26`
- Grosor de trazo de carriles y curvas: `1.5px` (`stroke-linecap="round"`), carriles de paso (`through`) con `stroke-opacity="0.72"`.
- Paleta armonizada dark-mode: `#38a3f1`, `#34d399`, `#f59e0b`, `#a78bfa`, `#f43f5e`, `#06b6d4`, `#eab308`, `#ec4899`.

### 4.2 Nodos SVG y Burbujas de Avatar (`GraphRow.tsx`)
- **Commit normal:** círculo de radio `11.5px` (`23px` diámetro), borde `1.5px` del color del carril, iniciales en `9.5px` (`font-weight: 650`), centradas ópticamente con `y={mid}` + `dy="0.35em"` y `letter-spacing="-0.02em"`.
- **Commit `HEAD`:** radio `12px` (`24px` diámetro), borde `1.9px` `#53f3ff` con `drop-shadow(0 0 6px rgba(83,243,255,0.75))`, iniciales en `10px`. Conector horizontal desde la pill en `#53f3ff` (`1.75px`) con glow.
- **Merge commit:** nodo doble concéntrico (`r=6` fondo oscuro + `r=2.4` relleno color del carril).
- **Hover en burbuja:** leve `scale(1.1)` + brillo sutil y apertura del tooltip de usuario (avatar, nombre completo, email, SHA y fecha exacta).
- **Nodo `// WIP`:** círculo punteado (`r=9.5`, `stroke-dasharray="3 2.5"`) con animación **Pulse**:
  - Anillo expansivo (`scale(0.95) → scale(1.65)`, opacidad `0.72 → 0`, `2.2s cubic-bezier(0.22, 1, 0.36, 1) infinite`).
  - Punto central (`r=3`) con latido suave (`scale(1) → scale(1.22)`, `2.2s ease-in-out infinite`).
  - Desactivado automáticamente bajo `@media (prefers-reduced-motion: reduce)`.

### 4.3 Pills de Ramas / Tags
- **Pill estándar:** `height: 25px`, `padding: 0 11px`, `gap: 6.5px`, `border-radius: 7px`, `font-size: 12px`, `font-weight: 500`.
- **Pill `HEAD` (rama activa):** más grande y con efecto neon:
  - `height: 28px`, `padding: 0 13px`, `gap: 7px`, `border-radius: 8px`, `font-size: 12.5px`, `font-weight: 700`.
  - Gradiente cian/teal (`#0ea5b7 → #0d7490 → #0c5873`), borde `1.5px solid #53f3ff`, doble halo exterior (`0 0 12px rgba(67,236,255,0.45), 0 0 24px rgba(14,165,183,0.28)`), reflejo superior interno e ícono `check-circle` de `15px` con glow.
  - Fila `HEAD` con lavado de fondo degradado cian sutil y bordes finos luminosos.

### 4.4 Iconografía Duotone (`GraphIcons.tsx`)
Íconos SVG inline (`13.5px`–`15px`) combinando relleno translúcido (`fill-opacity: 0.22–0.30`) y trazo limpio (`stroke-width: 1.7–1.9`):
- `HEAD` (`check-circle`), `Local` (`git-branch` con nodos rellenos), `Remote` (nube duotone), `Tag` (etiqueta con perforación), `WIP` (lápiz/edición), `Merge` (`git-merge`), más acciones de menú contextual (`copy`, `cherry-pick`, `revert`, `pull-request`).

### 4.5 Columnas Redimensionables
- Anchos iniciales sugeridos: `BRANCH / TAG: 235px`, `GRAPH: max(198px, dinámico según carriles)`, `COMMIT MESSAGE: minmax(220px, 1fr)`, `AUTHOR: 155px`, `DATE: 96px`.
- Divisores en header (`height: 36px`) siempre visibles como un mini grip vertical doble tenue (`rgba(255,255,255,0.16)`).
- Al hacer hover o arrastrar: se transforma en línea cian/azul luminosa (`#38a3f1`) + guía vertical completa a lo largo de la tabla.
- Doble click en un divisor restaura el ancho por defecto; los anchos se persisten en `localStorage`.

### 4.6 Tooltips, Barra de Filtros e Inputs Modernos
- **Tooltips (`GraphTooltip.tsx`):** renderizados en capa fija (`position: fixed`, `backdrop-filter: blur(12px)`) con detección de bordes de viewport. Se activan en:
  - Pills de ramas/tags (nombre completo, tipo, SHA, hint de checkout/drag).
  - Burbujas de avatar (avatar, nombre, email, SHA, fecha exacta).
  - Mensaje de commit, autor y fecha relativa.
- **Barra superior del grafo:** input de búsqueda moderno con ring de foco y badge `Ctrl K`, chips segmentados (`Todos`, `Con ramas`, `Tags`, `Merges`), selector de autor estilizado y botón `Nueva rama`.
- **Popover `Crear nueva rama` (`CreateBranchPopover.tsx`):** reemplaza `window.prompt`; muestra commit/rama base, input con validación en vivo de nombres Git válidos, switch "Hacer checkout al crear" y acciones claras.

---

## 5. Decisiones que quedan para la implementación
- Estrategia de filtrado: filtrar en memoria sobre los `rows` ya cargados en `useRepoStore` (sin requerir cambios inmediatos en el backend Rust), dejando preparado el punto de extensión si más adelante se agrega búsqueda server-side en `git log`.
- Mantener la compatibilidad con los tests existentes (`CommitGraph.test.tsx`, `GraphRow.test.tsx`, `laneGeometry.test.ts`), actualizando expectativas de `ROW_HEIGHT` y `LANE_WIDTH` y sumando cobertura para columnas redimensionables, filtros y popover de nueva rama.
