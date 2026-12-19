# YPmind_PC Workspace Rules

## Git Shortcut Commands (`git-pull`, `git-push`)

Target repository: `https://github.com/seungwan76/YPmind_PC.git` (remote `origin`, branch `main`).

- When the user enters **`git-pull`**, activate and follow `.agents/skills/git-pull/SKILL.md` to safely pull the latest changes from `origin/main`.
- When the user enters **`git-push`**, activate and follow `.agents/skills/git-push/SKILL.md` to safely verify, stage, commit, and push completed work to `origin/main`.

## Safety Constraints for Git Operations

- Never stage, commit, or push `.env`, `.env.local`, hardcoded API keys (`AIzaSy...`), `node_modules/`, `dist/`, `build/`, `src-tauri/target/`, `src-tauri/gen/`, or files exceeding GitHub's 100 MB limit.
- Under `release/`, keep **only** `release/YPmind.exe` and `release/YPmind_App/YPmind.exe` tracked (as configured in `.gitignore`). Never delete or overwrite the user's local untracked data under `release/` (`.env`, `.last_mindmap.json`, `ypimg/`, backups, work documents).
