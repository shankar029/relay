# Workspace (multi-repo) mode

Cwd is not a git repo but has child git repos (e.g. a parent folder with several clones). `harness_state init` creates a local-only container `<root>/.relay-features/<slug>/` (a tiny git repo holding `.ai/<slug>/`) and creates one worktree per touched repo lazily inside it as `<container>/<repo>` on branch `relay/<slug>`.

- All paths are repo-qualified (`pi/src/x.js`).
- Architect: set `plan.repos`, `slice.repo`, and prefix every `files.own` / `tests` / `read` glob with the repo name; one slice = one repo; record cross-repo contracts (API shapes, event names) as pinned contracts, and put the producing repo's slice in an earlier wave than its consumer.
- Researchers read the main checkouts at `<root>/<repo>` (read-only).
- `relay_checks` runs per repo; `pr_draft` writes `pr.md` plus `pr-<repo>.md` per repo; `relay_pr` opens one cross-linked PR per repo.
- More: `docs/multi-repo.md`.
