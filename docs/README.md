# BSignalR documentation site

The source of https://six-tech.github.io/BSignalR/. An [Astro](https://astro.build) static site: a
landing page plus documentation for the client, server, codegen, protocol, and project workflows,
with sidebar navigation, table of contents, Pagefind search, Mermaid diagrams, and prev/next links.

```sh
pnpm install --frozen-lockfile
pnpm dev            # http://localhost:4321/BSignalR/
pnpm build          # static site in dist/ plus the search index
pnpm check:links    # verify every internal link and anchor in dist/
```

## Where things live

| Path | What |
|---|---|
| `content/index.md` | Landing page: hero, facts, feature cards, quick tour (frontmatter drives the hero) |
| `content/docs/client/*.md` | Native Blood client guides, transports, lifecycle, TLS caveats, errors, and limitations |
| `content/docs/server/*.md` | Sans-I/O server core, hubs, `bsignalr_gen` codegen, streaming, auth, HTTP host, and parity |
| `content/docs/project/*.md` | Workspace architecture, verification layers, and release workflow |
| `site.config.mjs` | Which Six library this site documents (`LIBRARY_ID = 'bsignalr'`) |
| `src/` | Layouts, components, Shiki light/dark themes (`blood: 'rust'`), styles, and Markdown plugins |

## Writing pages

Every documentation page starts with frontmatter and plain Markdown with no `# H1`:

```yaml
---
title: Hub protocols
description: One sentence for search results and the meta tag.
group: Client
order: 50
---
```

- Link between pages with a relative path to the `.md` file (`[TLS](./tls.md#caveats)`).
  The build rewrites it and **fails on a broken link**; site-root paths are rejected.
- Callouts: `:::tip Title`, paragraph text, `:::` on consecutive lines (`tip`, `info`, `note`,
  `warning`, `danger`).
- Code fences use `blood`, `json`, `bash`, `csharp`, `yaml`, `toml`, `diff`, or `text`.
- Diagrams: a `mermaid` fence renders as SVG in the browser and follows the light/dark theme.
  Prefer `flowchart TB` for diagrams with many nodes; the reading column is narrow.

## Deployment

`.github/workflows/docs.yml` builds this directory on every pull request touching `docs/**` or the
workflow, and deploys `docs/dist` to GitHub Pages on pushes to `main`. Pages must be configured with
**Source: GitHub Actions** (`build_type: workflow`).
