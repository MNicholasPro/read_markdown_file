# Professional Markdown Reader Demo

Welcome to the **Markdown Pro Reader**! This document demonstrates the reader's features.

## Features

- ✅ Outline navigation (sidebar TOC with scrollspy)
- ✅ In-document search (`Ctrl+F`, Enter / Shift+Enter to cycle)
- ✅ Reading progress bar + word count + estimated reading time
- ✅ Syntax-highlighted code blocks with one-click copy
- ✅ Mermaid diagrams: fullscreen view, PNG / SVG export
- ✅ Drag & drop, recent files, CLI file argument
- ✅ Dark / light themes with adjustable accent hue
- ✅ Export rendered HTML (`Ctrl+S`) and print to PDF (`Ctrl+P`)
- ✅ Image lightbox with zoom & pan

## Tables (GFM)

| Feature | Shortcut | Notes |
|---------|----------|-------|
| Open file | `Ctrl+O` | Also drag & drop a `.md` file |
| Search | `Ctrl+F` | Enter = next, Shift+Enter = previous |
| Theme toggle | `Ctrl+D` | Dark / light |
| Font size | `Ctrl+=` / `Ctrl+-` / `Ctrl+0` | Persisted across sessions |
| Sidebar | `Ctrl+B` | Show / hide |

## Task list

- [x] Outline & scrollspy
- [x] Full-text search with hit counter
- [ ] Footnotes support
- [ ] Multi-tab reading

## Code blocks

```javascript
// Syntax highlighting is now actually working (marked v18 dropped the
// `highlight` option — the renderer post-processes with highlight.js)
function debounce(fn, ms = 200) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(null, args), ms);
  };
}
```

```python
def fib(n: int) -> int:
    a, b = 0, 1
    for _ in range(n):
        a, b = b, a + b
    return a
```

## Mermaid diagrams

```mermaid
graph TD
    A[Start] --> B{Search query?}
    B -->|Yes| C[Highlight matches]
    B -->|No| D[Read document]
    C --> E[Enter: next hit]
    E --> B
    D --> F[Progress bar updates]
```

```mermaid
sequenceDiagram
    participant User
    participant Renderer
    participant Main
    User->>Renderer: Ctrl+S (export HTML)
    Renderer->>Main: save-file IPC
    Main->>Main: showSaveDialog + write
    Main-->>Renderer: saved path
    Renderer-->>User: toast ✓
```

## Blockquote

> A good reader disappears behind the content.
> — every markdown reader author, eventually

---

Open `sample.md` from any other location to test **recent files**, and try dragging a `.md` file onto the window.