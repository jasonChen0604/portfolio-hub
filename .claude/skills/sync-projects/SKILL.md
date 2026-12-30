---
name: sync-projects
description: Keep projects-list.md and each project's CLAUDE.md up to date - find new projects, refresh stale rows, flag outdated docs, then batch-run init-claude-md where needed. Triggers when the user says "sync projects", "scan projects", "list my projects", "find all projects", "batch init", "update CLAUDE.md", "initialize unfinished projects", "掃描專案", or "更新專案清單".
---

# Sync Projects Skill

## Goal
Bring `projects-list.md` in line with what is on disk, then create or refresh `CLAUDE.md` for the projects that need it. The user can ask for only the scan (Steps 1-3) or only the batch (Steps 4-6).

## Table format
```
| # | Active | Project Name | Path | Type | Last Commit | CLAUDE.md | Version | Description |
```
**Latest version** (used here and by `generate-tech-profile-json`) = the highest value in the "Version" column, compared numerically (`2.10` > `2.9`), ignoring `—`, `-` and blanks. If there is none, every CLAUDE.md counts as outdated.

## Steps

### Step 1: Scan
Default root is `~/project` (use the path the user gives, if any). Confirm that it exists, then run:

```bash
BASE_DIR="$HOME/project"
MAX_DEPTH=4
MARKERS=(
  "package.json" "Cargo.toml" "go.mod" "pyproject.toml" "requirements.txt"
  "setup.py" "Makefile" "pom.xml" "build.gradle" "CMakeLists.txt" ".git"
  "composer.json" "Gemfile" "Dockerfile" "dockerfile"
  "docker-compose.yml" "docker-compose.yaml" "compose.yml" "compose.yaml"
)

is_project_root() {
  local dir="$1"
  for marker in "${MARKERS[@]}"; do
    [[ -e "$dir/$marker" ]] && return 0
  done
  return 1
}

collect_projects() {
  local dir="$1" depth="$2"
  [[ "$depth" -gt "$MAX_DEPTH" ]] && return
  if is_project_root "$dir"; then
    echo "$dir"
    return
  fi
  while IFS= read -r subdir; do
    collect_projects "$subdir" $(( depth + 1 ))
  done < <(find "$dir" -mindepth 1 -maxdepth 1 -type d \
    ! -name "node_modules" ! -name ".git" ! -name ".venv" \
    ! -name "__pycache__" ! -name "dist" ! -name "build" ! -name "packages")
}

collect_projects "$BASE_DIR" 0
```
A directory with a marker is a project root; do not recurse into it. Skip git worktrees (`.git` is a file, not a directory): they are extra checkouts of a project already listed.

### Step 2: Collect metadata
- **Type**, from the markers: Node.js, Python, Docker, Docker Compose, Go, Rust, Java, C/C++, PHP, Ruby, Git
- **Last commit**: `git -C <dir> log -1 --format=%ar` (`—` if not a git repo)
- **CLAUDE.md** ✅/❌ and **Version** (`skill_version` in its frontmatter, else `—`)
- **Description**: CLAUDE.md `one_line_description`, else `package.json` `description`, else the first non-heading README line (max 80 chars)
- **Stale docs**: count the commits made since CLAUDE.md last changed:
  `git -C <dir> rev-list --count "$(git -C <dir> log -1 --format=%H -- CLAUDE.md)"..HEAD`
  Flag the project at 30 or more. If CLAUDE.md is untracked, compare its modification time with the last commit date.

### Step 3: Update projects-list.md
- Append a row for each new path (Active ✅, next `#`).
- On existing rows refresh only Last Commit, CLAUDE.md and Version. Never change Active, Path, Description or the order.
- List rows whose path no longer exists. Ask before changing or removing them (the project may have moved).
- Update the header count and scan date.

Report: new projects, missing paths, and stale docs with their commit counts.

### Step 4: Choose what to initialize
Candidates are Active ✅ rows where CLAUDE.md is ❌, Version is below the latest, or the docs were flagged stale. Take the first N (default 5, or the number the user gives). **Show the list and wait for confirmation.**

### Step 5: Run init-claude-md, at most 3 in parallel
```bash
cd <project path> && claude --permission-mode acceptEdits -p "/init-claude-md"
```
Start each group of up to 3 with `run_in_background: true`, and wait for the group to finish before starting the next. Do not use `--dangerously-skip-permissions`: auto mode blocks it. If one project fails, record it and carry on.

After each group, read `skill_version` and `one_line_description` from every new CLAUDE.md and update that row (CLAUDE.md, Version, Description).

### Step 6: Report
Projects processed, succeeded, failed (with names). If any docs changed, suggest running `/generate-tech-profile-json`.
