---
name: git-push
description: >-
  Safely validates, stages, commits, and pushes completed YPmind_PC work to
  https://github.com/seungwan76/YPmind_PC.git (origin/<current-branch>).
  Use this skill whenever the user says "git-push" or asks to commit and push
  project changes to GitHub.
---

# `git-push` Workflow (YPmind_PC)

Safely commit and push local changes to `https://github.com/seungwan76/YPmind_PC.git` (`origin/<current-branch>`).

## Steps

1. **Locate the Git repository, detect the current branch, and check remote/working tree**
   - Run inside the workspace (if the workspace root is not a Git repository itself, check whether a project subfolder such as `YPmind_PC/` contains `.git` and run commands there):
     ```powershell
     git rev-parse --show-toplevel
     git branch --show-current
     git remote -v
     git status --short --branch
     ```
   - If no Git repository exists in the current project, stop and inform the user.
   - Save the output of `git branch --show-current` as `<branch>`. If it is empty (detached `HEAD`), stop and ask the user which branch to push to.
   - Confirm `origin` is `https://github.com/seungwan76/YPmind_PC.git`. If missing or different, stop and confirm with the user.
   - Optionally check the configured upstream with `git rev-parse --abbrev-ref --symbolic-full-name "@{u}"`; if it differs from `origin/<branch>`, report the mismatch and confirm with the user before pushing.
   - If there are no changes to commit and local `<branch>` is already up to date with `origin/<branch>`, report that there is nothing to push and stop.
2. **Safety & secret verification before staging/committing**
   - Confirm `.gitignore` still excludes `.env`, `.env.local`, `node_modules/`, `dist/`, `build/`, `src-tauri/target/`, `src-tauri/gen/`, `default*.json` (except `src-tauri/capabilities/default.json`), and untracked user data/backups under `release/` (keeping only `release/YPmind.exe` and `release/YPmind_App/YPmind.exe` tracked).
   - Stage changes with `git add -A`.
   - Inspect `git status --short` and verify:
     - No `.env`, `ypimg/`, `.zip` backup, personal document, or `default*.json` data file (other than `src-tauri/capabilities/default.json`) is staged.
     - No staged text file contains a hardcoded Google API key (`AIzaSy[0-9A-Za-z_-]{15,}`).
     - No staged file exceeds 100 MB (GitHub limit).
3. **Commit**
   - Create a concise, descriptive commit message summarizing the actual changes (e.g., `fix: ...`, `feat: ...`, `chore: ...`). If the user supplied a commit message, use it.
   - Run `git commit -m "<message>"`.
4. **Push & verify**
   - Run `git push origin <branch>` (requires network access outside the sandbox if sandbox blocks network).
   - If no upstream tracking branch is configured for `<branch>`, confirm with the user before running `git push -u origin <branch>` if unintended remote branch creation is possible.
   - If rejected because `origin/<branch>` is ahead, stop and report it (or pull cleanly only when safe without overwriting remote work).
   - Verify with `git ls-remote origin` and `git status --short`.
   - Report the target branch (`<branch>`), commit hash, commit message, changed files, and GitHub URL (`https://github.com/seungwan76/YPmind_PC`) in Korean.
