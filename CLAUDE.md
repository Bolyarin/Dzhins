# Dzhins

Product: [docs/spec.md](docs/spec.md). Plan: [docs/plan.md](docs/plan.md).

## Working rules

- Run `npm`, `npx` and `cargo` only inside the task's git worktree. Check the current folder first: it must be the worktree folder with the project's `package.json` (for `cargo`, that folder or its `src-tauri`). Elsewhere, npm can change another project's `node_modules`.
- When you run the app for tests, use a test app identifier (not `com.dzhins.desktop`) and test folders for trees. A test identifier does not change the default tree folder.
- Never open, save to or delete anything in `%USERPROFILE%\Documents\Dzhins` or in the installed app's data (`%APPDATA%\com.dzhins.desktop`, `%LOCALAPPDATA%\com.dzhins.desktop`).
- Use only invented names and data in tests, fixtures, examples, docs, commit messages and PR texts. Never copy names, dates or places from the user's trees, screenshots, messages or task briefs, even when a brief names real people.
