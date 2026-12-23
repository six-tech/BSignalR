---
title: Releasing
description: Lockstep vX.Y.Z versioning across all six package.blood manifests, automated GitHub Releases, source archives, SHA256SUMS.txt, and consumer installation snippets.
group: Project
order: 320
---

All six packages in `BSignalR` share one version number matching the Git tag (`v1.2.0` requires `version: "1.2.0"` in every `pkg/bsignalr_*/package.blood` manifest) and match the upstream `dXn.SignalR` release line.

## Consuming a release

Install any package directly from a Git tag with `blood pkg add`:

```sh
blood pkg add github:six-tech/BSignalR@v1.2.0 --path pkg/bsignalr_client
```

Other workspace packages use the same tag with their respective paths:

```sh
blood pkg add github:six-tech/BSignalR@v1.2.0 --path pkg/bsignalr_protocol
blood pkg add github:six-tech/BSignalR@v1.2.0 --path pkg/bsignalr_msgpack
blood pkg add github:six-tech/BSignalR@v1.2.0 --path pkg/bsignalr_server
blood pkg add github:six-tech/BSignalR@v1.2.0 --path pkg/bsignalr_server_http
blood pkg add github:six-tech/BSignalR@v1.2.0 --path pkg/bsignalr_gen
```

Or declare the dependency explicitly in `package.blood`:

```blood
Dep {
    name: "bsignalr_client"
    source: .Git { url: "https://github.com/six-tech/BSignalR", tag: "v1.2.0", path: "pkg/bsignalr_client" }
}
```

## Automated release workflow

`.github/workflows/release.yml` runs on pushes of `v*.*.*` tags and on manual `workflow_dispatch` with an explicit `tag` input:

1. Validates the tag format (`vX.Y.Z`) and checks out that exact tag.
2. Reads `version:` from all **six** manifests and fails immediately if any one disagrees with the tag:
   - `pkg/bsignalr_protocol/package.blood`
   - `pkg/bsignalr_msgpack/package.blood`
   - `pkg/bsignalr_server/package.blood`
   - `pkg/bsignalr_gen/package.blood`
   - `pkg/bsignalr_server_http/package.blood`
   - `pkg/bsignalr_client/package.blood`
3. Installs Clang 16+ and pinned Blood `0.0.19`.
4. Runs the full release gate: `blood pkg fetch`, `blood check`, `blood lint`, and `blood test --release --all-reaching`.
5. Builds `dist/bsignalr-${VER}.tar.gz` via `git archive` and writes `dist/SHA256SUMS.txt`.
6. Creates or updates the GitHub Release attaching the archive and checksums, with install instructions for all six packages.

## Documentation deployment

`.github/workflows/docs.yml` builds `docs/` on pull requests touching `docs/**` or the workflow itself, and deploys `docs/dist` to GitHub Pages on pushes to `main` using `actions/configure-pages@v6`, `actions/upload-pages-artifact@v5`, and `actions/deploy-pages@v5`.

Repository setting required once: **Settings -> Pages -> Build and deployment -> Source: GitHub Actions** (`build_type: workflow`).

## Release checklist

1. Update `version:` identically across all six `pkg/bsignalr_*/package.blood` files and add a matching section to `CHANGELOG.md`.
2. Ensure zero `unsafe` in `**/*.blood`, zero lint findings, and clean dev + release suites against the default `.blood/store`.
3. Commit on `main`, push `main`, tag `vX.Y.Z`, and push the tag to trigger `release.yml`.
