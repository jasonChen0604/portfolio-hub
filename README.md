# Personal Home Page — Portfolio Automation Kit

> 自動化作品集管理工具，以 Claude Code Skills 彙整各專案的 CLAUDE.md 與程式碼，產生個人網站資料  
> Automated portfolio kit: Claude Code Skills turn every project's CLAUDE.md and code into the data behind this site.

🔗 **Live Demo:** [jason-chen-1cb56.web.app](https://jason-chen-1cb56.web.app/)
📝 **專案介紹 / Write-up:** [I fed my tech profile into a homepage generator so I'd never have to write about my projects again](https://medium.com/@jason-chen-0604/i-fed-my-tech-profile-into-a-homepage-generator-so-id-never-have-to-write-about-my-projects-f16b1df47899?sharedUserId=jason-chen-0604)

---

## 目錄 / Table of Contents

- [中文說明](#中文說明)
- [English Guide](#english-guide)

---

## 中文說明

> 📦 這套流程的通用版已獨立為專案 **[codebase-to-portfolio](https://github.com/jasonChen0604/codebase-to-portfolio)**，想用在自己的專案請安裝該版本；此 repo 的 `.claude/skills/` 是我自己網站用的客製版。

### 這是什麼？

這個 repo 是個人作品集的**管理中心**，包含：

- `projects-list.md` — 追蹤本機所有軟體專案的狀態索引（不進版控）
- `.claude/skills/` — 維護作品集資料與部落格的 Skill，在此 repo 目錄開啟 Claude Code 即可使用

產生單一專案 `CLAUDE.md` 的 Skill（`init-project-doc`）請從 [codebase-to-portfolio](https://github.com/jasonChen0604/codebase-to-portfolio) 安裝。本 repo 的 `/sync-projects` 會呼叫全域安裝的 `/init-claude-md`。

### Skill 說明

| Skill | 功能 |
|-------|------|
| `/sync-projects` | 掃描 `~/project`，更新 `projects-list.md`，標出過期的 `CLAUDE.md`，並可批次重新產生（每批最多 3 個並行） |
| `/generate-tech-profile-json` | 彙整各專案 `CLAUDE.md` 並比對正式分支的程式，產出網站使用的 `tech-profile/` |
| `/medium-to-markdown` | 將 Medium 文章轉成 `content/blog/` 的 Markdown |
| `/migrate-blog-posts` | 從 tool_project 同步新文章到 `content/blog/` |

### 使用流程

```
1. /sync-projects 更新索引與過期的 CLAUDE.md
2. 在 projects-list.md 將不想處理的專案 Active 改為 ❌
3. /generate-tech-profile-json 更新 tech-profile/
4. pnpm build，確認後 pnpm deploy:firebase
```

---

### 套用 Claude Design 視覺重新設計

這個網站的首頁與全站樣式（深色 oklch 配色、JetBrains Mono / Inter 字體、卡片式排版）是先在 [Claude Design](https://claude.ai/design) 完成設計，再由 Claude Code 依照設計稿重新實作成 Next.js + MUI Joy 元件。實際採用的流程如下：

1. **在專案根目錄放入從 Claude Design 匯出的 HTML**
   從 Claude Design 專案匯出 bundled HTML（例如 `claude-design.html`），放在專案根目錄。這份檔案是自我解壓縮的靜態頁面，可直接在瀏覽器開啟預覽，也可作為後續 prompt 的參考依據。此檔案已加入 `.gitignore`，不會被提交。

2. **用 Playwright MCP 造訪 Claude Design 的 public demo URL**
   若已有 Claude Design 專案發布的分享連結（`https://claude.ai/design/p/<project-id>` 或 artifact 連結），直接請 Claude Code 用 Playwright MCP（`browser_navigate` + `browser_take_screenshot`）開啟並截圖，藉此取得目前設計稿的實際渲染結果（而非只讀原始碼），確保完全比對到最新視覺效果。

3. **在 prompt 中明確要求「完全重新參考設計網頁」**
   下指令時明確說明「不要保留原先設計，完全套用 Claude Design 的視覺系統」，讓 Claude Code 知道這是整體視覺重構，而不是在既有元件上做局部調整。範例 prompt：
   > 完全套用 claude design 設計的 UI，不要保留原先的設計

   Claude Code 會依此讀取設計稿的配色 token、字體、排版結構，並對照專案既有的資料層（`lib/data/`）與元件慣例（MUI Joy `sx` prop），重新實作對應元件，而不是照抄設計稿的 HTML/CSS。

> 💡 建議在套用大範圍視覺變更後，用 Playwright MCP 對正式頁面（`localhost` 或部署網址）截圖比對，確認深色/淺色模式、雙語切換都正常運作後再提交。

---

## English Guide

> 📦 A general-purpose version of this pipeline lives in its own project, **[codebase-to-portfolio](https://github.com/jasonChen0604/codebase-to-portfolio)** — install that one for your own projects. The Skills in this repo's `.claude/skills/` are customized for this site.

### What is this?

This repo is a **portfolio management center** containing:

- `projects-list.md` — an index tracking the status of all local software projects (not committed)
- `.claude/skills/` — Skills that maintain the portfolio data and blog; open Claude Code in this repo to use them

To generate `CLAUDE.md` for a single project, install the `init-project-doc` Skill from [codebase-to-portfolio](https://github.com/jasonChen0604/codebase-to-portfolio). This repo's `/sync-projects` calls a globally installed `/init-claude-md`.

### Skills Reference

| Skill | Description |
|-------|-------------|
| `/sync-projects` | Scan `~/project`, update `projects-list.md`, flag stale `CLAUDE.md` files, and optionally regenerate them in batches (up to 3 in parallel) |
| `/generate-tech-profile-json` | Aggregate every project's `CLAUDE.md`, cross-check it against the production branch, and write the `tech-profile/` data the site uses |
| `/medium-to-markdown` | Convert a Medium article to Markdown in `content/blog/` |
| `/migrate-blog-posts` | Copy new posts from tool_project into `content/blog/` |

### Workflow

```
1. /sync-projects to refresh the index and stale CLAUDE.md files
2. Set Active to ❌ in projects-list.md for projects you want to skip
3. /generate-tech-profile-json to update tech-profile/
4. pnpm build, check the result, then pnpm deploy:firebase
```

---

### Applying a Claude Design visual redesign

The site's home page and shared chrome (dark oklch palette, JetBrains Mono / Inter typography, card-driven layout) were first designed in [Claude Design](https://claude.ai/design), then reimplemented as Next.js + MUI Joy components by Claude Code. The workflow used:

1. **Drop the exported HTML into the project root**
   Export the bundled HTML from the Claude Design project (e.g. `claude-design.html`) and place it at the repo root. This is a self-unpacking static page you can open directly in a browser to preview, and it doubles as reference material for prompting. This file is gitignored and never committed.

2. **Use Playwright MCP to visit the Claude Design public demo URL**
   If a Claude Design project share link is available (`https://claude.ai/design/p/<project-id>` or an artifact link), have Claude Code open it with Playwright MCP (`browser_navigate` + `browser_take_screenshot`) to capture the actual rendered output — not just the source — so you're comparing against the design's real current state.

3. **Explicitly ask for a full re-implementation from the design in the prompt**
   State clearly that the redesign should replace the existing look entirely, not patch individual components. Example prompt:
   > Fully apply the Claude Design UI — don't keep the original design

   Claude Code will then read the design's color tokens, typography, and layout structure, and reimplement the equivalent components against the project's existing data layer (`lib/data/`) and component conventions (MUI Joy `sx` prop) — rather than copying the design's raw HTML/CSS verbatim.

> 💡 After a broad visual change, screenshot the live page (localhost or the deployed URL) with Playwright MCP to confirm dark/light mode and both languages still render correctly before committing.

---

### Directory Structure

```
personal-home-page/
├── projects-list.md              # Master project index (gitignored)
├── tech-profile/                 # Generated JSON data (gitignored)
├── content/blog/                 # Blog posts
└── .claude/
    └── skills/
        ├── sync-projects/
        ├── generate-tech-profile-json/
        ├── medium-to-markdown/
        └── migrate-blog-posts/
```
