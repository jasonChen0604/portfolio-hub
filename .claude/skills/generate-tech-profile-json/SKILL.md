---
name: generate-tech-profile-json
description: Generate structured JSON tech profile files from all latest-version CLAUDE.md files, cross-checked against the code on each production branch. Outputs a split-file directory tech-profile/ (not monolithic JSON) for efficient incremental updates. Triggers when the user says "generate tech profile json", "generate tech profile", "build tech profile", "generate skill tree", "build json profile", "export json profile", "生成 JSON 技術檔案", "產出 JSON 技術樹", "產出個人技術樹", or "建立 JSON 技術報告".
---

# Generate Tech Profile JSON Skill

## Goal
Read all CLAUDE.md files from projects with the latest `skill_version`, extract structured frontmatter data, cross-check it against the code (Step 3a), then generate a **`tech-profile/` split-file directory** (schema version 2.0).

**Output layout:**
```
tech-profile/
├── meta-en.json / meta-zh.json  # meta + profile + linkedin
├── domains-en.json / domains-zh.json
├── tag-index-en.json / tag-index-zh.json
├── product-groups-en.json / product-groups-zh.json
└── projects/
    ├── <hash>.en.json         # one file per project, EN
    └── <hash>.zh.json         # one file per project, ZH-TW
```

**Why split?** Each file is 1–15KB. Incremental runs only rewrite changed project files + rebuild the 6 index files. Token cost scales with changed projects, not total project count.

**Incremental update logic:**
1. Load existing `tech-profile/meta-en.json` → get `source_version` and `generated_at`
2. Load all `tech-profile/projects/*.en.json` → build in-memory cache
3. For each project: compute hash. It is unchanged only if `source_version` is still the latest **and** its production branch has no commits since `generated_at`
   - Unchanged → skip (reuse cached file, zero token cost)
   - New or changed → read CLAUDE.md, run Step 3a, write `<hash>.en.json` + `<hash>.zh.json`
4. Always rebuild index files (domains, tag-index, product-groups) from all project files
5. Write `meta-en.json` / `meta-zh.json` with updated totals

On first run (no existing `tech-profile/`), process all projects.

---

## JSON Schema

Both files conform to this schema:

```jsonc
{
  "meta": {
    "generated_at": "2026-06-19T12:00:00+08:00",  // ISO8601 +08:00
    "source_version": "2.0",
    "total_projects": 95,
    "lang": "en"  // "en" | "zh-TW"
  },

  "profile": {
    "name": "Jason Chen",
    "title": "Full-Stack Engineer",           // EN: "Full-Stack Engineer" / ZH: "全端工程師"
    "title_alt": "Software Engineer",         // EN alternative / ZH: "軟體工程師"
    "email": "jason.chen.develop@gmail.com",
    "summary": "<paragraph>",                 // EN paragraph / ZH 繁體段落 (3–5 sentences, synthesized from all 技術亮點)
    "highlights": ["<bullet>", "..."],        // 5–6 short bullets rendered as the homepage hero's bulleted list — see Step 7b, NEVER drop/regenerate-away this field
    "key_skills": ["<tag>", "..."],           // 5-6 short skill-tag chips rendered under the hero bullets — see Step 7b
    "linkedin_about": "<paragraph>",          // LinkedIn-ready About section (EN) / ZH: LinkedIn「關於」欄位 (ZH)
    "years_of_experience": 8,                 // derived from oldest project last_commit
    "total_projects": 95
  },

  "domains": [
    {
      "id": "frontend",                       // snake_case, stable identifier
      "label": "Frontend",                    // EN label / ZH: "前端開發"
      "icon": "🖥",
      "project_count": 10,
      "summary": "<EN paragraph>",           // EN: domain expertise paragraph / ZH: 繁體段落
      "skills": [
        {
          "tag": "React",
          "level": "expert",                  // "expert" | "proficient" | "familiar" — derived from project count + status
          "project_count": 8,                 // MUST equal projects.length — derived from it, not estimated separately
          "projects": [                       // ALL project ids that have this tag — no sampling, no truncation
            "project-management-system-frontend",
            "lab-space-rack-management-frontend"
            // ... every matching project id
          ]
        }
      ]
    }
  ],

  "projects": [
    {
      "id": "3a7f2c1b09e4",                            // SHA-256[:12] of project folder path relative to ~/project/
      "name": "Project Management System — Frontend",  // display_name (privacy-safe), never a brand/client name
      "category": "Enterprise Web Application",   // EN category / ZH: 繁體類別
      "status": "Production",                      // EN / ZH translated
      "status_badge": "[P]",
      "featured": false,
      "tags": ["React", "NestJS", "Azure AD", "WebSocket", "CASL"],
      "core_tech": "TypeScript / React 18 + Vite 3",
      "database": "PostgreSQL, Redis",
      "deployment": "Docker Swarm / GitLab CI",
      "description": "...",                        // EN translated / ZH original
      "domain_primary": "frontend",                // primary domain id
      "domains": ["frontend", "backend"]           // all applicable domain ids
    }
  ],

  "tag_index": [
    {
      "tag": "React",
      "domain_id": "frontend",
      "domain_label": "Frontend",             // EN / ZH translated
      "project_count": 8,
      "level": "expert"
    }
  ],

  "linkedin": {
    "headline": "Full-Stack Engineer | NestJS · Next.js · Docker · AI/LLM",   // EN / ZH
    "about": "<3–5 sentence paragraph>",      // same as profile.linkedin_about, formatted for direct paste
    "skills_list": ["TypeScript", "React", "NestJS", "Next.js", "Docker", "PostgreSQL", "LangGraph", "Azure OpenAI"],
    // top 20 skills sorted by: featured projects first, then project_count desc
    "experience_highlights": [
      // For each domain with ≥3 projects, one bullet point summarizing key projects by display_name (no raw project codes)
      "Led development of an enterprise lab management platform serving 500+ engineers across multiple factory sites, built with NestJS + Next.js + Docker Swarm."
    ]
  },

  "product_groups": [
    {
      "product_name": "Lab Space & Rack Management",
      "project_count": 4,
      "roles": ["Frontend", "Backend (Laravel)", "Backend (NestJS)", "Docker / Infra"],
      "status": "Production",
      "projects": [
        { "id": "lab-space-rack-management-frontend", "role": "Frontend", "status": "Production" }
      ]
      // projects[] contains id + role + status only — full data lives in projects[]
    }
  ]
}
```

---

## Execution Steps

### Step 1: Get the latest version
Take the highest value in the "Version" column of `projects-list.md`, compared numerically (`2.10` > `2.9`), ignoring `—`, `-` and blanks.
- If there is none, abort and tell the user to run `/sync-projects` first.

### Step 2: Filter projects
Read `projects-list.md`, filter rows where:
1. "Active" column is ✅
2. "CLAUDE.md" column is ✅
3. "Version" column equals the latest version string

Collect each matching project's **Path** column. Expand `~/` → `/Users/jason/`.

### Step 3: Read CLAUDE.md frontmatter (batch up to 10 in parallel)
For each project, read `<path>/CLAUDE.md` and extract:
- `project_name`, `category`, `status`, `tags` (array), `one_line_description`
- `core_tech`, `database`, `deployment`, `featured`
- Also extract `技術亮點` bullet text from `## 📋 Portfolio Summary` section body
- Also record `path` — the project's absolute path (used for grouping in Step 3c)

### Step 3a: Cross-check against the code
CLAUDE.md goes stale, and a skill missing from it never reaches the site (a full RAG pipeline with reranking was missed this way). For every new or changed project:

1. `git fetch`, then read the production branch (`origin/prd`, else `origin/main` or `origin/master`), not the working tree: local checkouts are often behind.
2. Compare the dependency files (`package.json`, `requirements.txt`, `composer.json`, ...) with `tags`.
3. Search source and config for techniques that no package name reveals:
   `git grep -niE 'rerank|embedding|rag|hybrid|bm25|tsvector|hnsw|vllm|ollama|qwen|bge-|langfuse|mcp|opentelemetry|vault' origin/prd -- src docs prisma`
4. Read the subjects of commits made since CLAUDE.md last changed, to catch new modules.

A lockfile hit, a comment or a plan document is not evidence: the feature must be implemented in code. Check `git log --format=%an` on that path, and leave out work the user did not do. Describe a feature as live only when something shows that it is; otherwise write "built".

**List the additions and let the user confirm them before writing.** Tell them which CLAUDE.md files are stale (`/sync-projects` refreshes them).

### Step 3b: Derive display names
After extracting fields, **derive a `display_name`** for each project:

#### Privacy-Safe Display Name Rules

**The core rule: `display_name` must describe only system function — never a client, company, brand, or product name.**

Two categories of names require sanitization:

**Category 1 — Project code prefixes** (structural identifiers in `project_name`):
- Patterns: `pa##`, `pt##`, `wp##`, `mm##`, or any 2–3 letter prefix followed by 2 digits (e.g. `pa00`)
- Action: strip prefix, derive name from `one_line_description`

**Category 2 — Client/brand/product names** (appear in `project_name` directly or as the display name after stripping suffixes):
- Known sensitive names (non-exhaustive, apply judgment for any unfamiliar name): listed in `.claude/privacy-blocklist.local.md`
- Also applies when the **derived display name itself** still contains a brand/client name — re-derive from `one_line_description`
- Action: replace with a purely functional description from `one_line_description`

**Deriving a safe display name:**
1. Extract the core system/feature name from `one_line_description` — translate to English for EN file; keep Chinese for ZH file
2. Append role suffix: `-web` → `— Frontend`, `-server` → `— Backend`, `-nest-server` → `— Backend (NestJS)`, `-docker` → `— Docker / Infra`, `-ios` / `-android` → `— iOS App` / `— Android App`; or derive from `core_tech`
3. If `one_line_description` also contains the client/brand name, paraphrase around the **function** not the brand

**Final check before output:** scan every output field for the tokens in `.claude/privacy-blocklist.local.md`. If found, re-derive.

**All output fields, not just `display_name`:** `description`, `summary`, `highlights`, resume `company` / `summary`, and `linkedin` text must not contain employer or client names, brand names, or internal project codes. Describe the organisation generically (e.g. "a technology manufacturing company"). Read the sensitive names from `.claude/privacy-blocklist.local.md` (gitignored; ask the user if it is missing) and grep every output file for them before finishing.

- Assign each project a stable **`id`**: `SHA-256(relPath)[:12]` where `relPath` is the project folder path relative to `~/project/` (e.g. `"company/team/project"`). This keeps IDs opaque (no brand/client leak) and stable (path doesn't change unless project is moved). In case of collision (extremely rare), append `__N` suffix before re-hashing.
- Use `display_name` as the `name` field in `projects[]`. Store the original `project_name` as `raw_name` for internal reference only (omit from output JSON).
- In `domains[].skills[].projects[]`: store only the `id` strings — no other fields. Consumer looks up full data in `projects[]` by id.
- In `product_groups[].projects[]`: store `{ id, role, status }` only — no `display_name` field.

Examples:
| `project_name` | ❌ Unsafe draft | ✅ `display_name` (EN) |
|---|---|---|
| `pa00-lab-booking-web` | — | Lab Booking System — Frontend |
| `pa00-lab-booking-nest-server` | — | Lab Booking System — Backend (NestJS) |
| `acme-ios` | Acme Mall App — iOS | Shopping Mall Membership App — iOS |
| `acme_clinic_server` | Acme Clinic — Backend | Medical Clinic Appointment System — Backend |
| `gitlab-ci-template` | — | GitLab CI/CD Template Library |

### Step 3c: Group projects by product
After deriving display names, group projects belonging to the same product/system:

**Grouping logic (apply both; either match triggers grouping):**
1. Projects sharing the same **parent directory path** → one product group
2. Projects whose `project_name` shares a **common prefix** after stripping role suffixes (`-web`, `-server`, `-nest-server`, `-docker`, `-backend`, `-frontend`, `-api`, `-cli`) → one product group

**For each group:**
- `product_name`: the shared functional name without role suffix (anonymized per display name rules)
- `projects`: array of members, each with `display_name`, `role` (Frontend / Backend / Backend NestJS / Docker / Infra / CLI), and `status`

Add a `product_groups` top-level array to both JSON files (after `tag_index`):

```jsonc
"product_groups": [
  {
    "product_name": "Lab Space & Rack Management",
    "project_count": 4,
    "roles": ["Frontend", "Backend (Laravel)", "Backend (NestJS)", "Docker / Infra"],
    "status": "Production",   // highest-priority status among members
    "projects": [
      { "id": "3a7f2c1b09e4", "role": "Frontend", "status": "Production" },
      { "id": "9f1bc234a5e7", "role": "Backend (Laravel)", "status": "Production" },
      { "id": "c82d0f6173ab", "role": "Backend (NestJS)", "status": "Production" },
      { "id": "7e45a912b0cf", "role": "Docker / Infra", "status": "Production" }
    ]
  }
]
```

Individual projects still appear in the `projects[]` array — `product_groups` is additive.

### Step 3d: Normalize tag synonyms
Raw `tags` pulled from CLAUDE.md frontmatter across 115+ projects frequently contain **the same technology written as different literal strings** — different casing (`Xdebug` vs `XDebug`), different separators/spacing (`Redux-Saga` vs `redux-saga` vs `Redux Saga`), abbreviations (`Ant` vs `Antd` vs `Ant Design`), or alternate product naming (`MUI` vs `Material UI`). Because every downstream consumer (`tag_index`, `domains[].skills[]`, `linkedin.skills_list`, and `lib/skills/hierarchyConfig.ts` on the site) matches tags by **exact string**, unnormalized variants silently fragment one skill into several small entries instead of one accurate one — undercounting `project_count` and cluttering the tag list.

**Before Step 4**, rewrite every project's `tags` array in place, mapping each tag through the canonical table below (case-sensitive exact match on the raw tag string). If a tag isn't in the table, keep it as-is — this table only covers known synonym clusters, it is not exhaustive.

**Canonical synonym table** (raw variant → canonical form used in output):

| Raw variant(s) | Canonical |
|---|---|
| `redux-saga`, `Redux Saga` | `Redux-Saga` |
| `Material UI` | `MUI` |
| `Ant`, `Antd` | `Ant Design` |
| `axios` | `Axios` |
| `Xdebug` | `XDebug` |
| `Socket.io` | `Socket.IO` |
| `GitLab CI/CD` | `GitLab CI` |
| `EFK Stack` | `EFK` |
| `GoogleMaps` | `Google Maps` |
| `EcPay` | `ECPay` |
| `SSL/TLS` | `SSL` |
| `Oracle DB` | `Oracle` |
| `Apache httpd` | `Apache` |
| `Ingress-Nginx` | `Nginx Ingress` |
| `Apollo Client` | `Apollo` |
| `CKEditor5` | `CKEditor` |

**Maintaining this table:** whenever Step 10.6 (or a manual pass) discovers a new synonym pair while syncing `hierarchyConfig.ts`, add a row here so future runs normalize it automatically at the source instead of relying on the config file to paper over it. Prefer the more specific/correct product name as canonical (e.g. `Ant Design` over `Antd`; `XDebug` over `Xdebug` — matches the tool's own branding), and prefer the form with the higher existing `project_count` when neither is clearly more correct, to minimize churn in `hierarchyConfig.ts`.

This step does not touch version-suffixed variants (`Laravel 8` vs `Laravel`, `.NET 6` vs `.NET`, `React 19` vs `React`) — those are intentionally kept distinct in `tags`/`tag_index` since they carry real version information; Step 10.6 handles surfacing them on the skills page by grouping them under the base skill's category.

### Step 4: Build domain mapping
Assign each tag to a domain. A tag may belong to several. Use best fit for tags not listed, and `other` when nothing fits.

| Domain id | Tags |
|---|---|
| `frontend` | React, Next.js, Vue.js, Nuxt 3, Vite, CSS Modules, MUI, Tailwind CSS, Redux, Redux-Saga, WebView, Static Site, Ant Design, HTML, CSS |
| `backend` | Node.js, NestJS, Express, Laravel, FastAPI, Flask, Fastify, REST API, GraphQL, WebSocket, BullMQ, Prisma, TypeORM, Swagger, OpenAPI |
| `ai_llm` | LangChain, LangGraph, OpenAI, On-Prem LLM, RAG, Reranking, Hybrid Search, Embeddings, LLM Evaluation, Weaviate, LangFuse, MCP, AI SDK, n8n, Claude Code |
| `database` | PostgreSQL, MySQL, MongoDB, Redis, SQLite, Oracle, OCI8, pgvector, Prisma, TypeORM, SQL Server |
| `devops` | Docker, Docker Compose, Docker Swarm, Nginx, GitLab CI, GitHub Actions, Kubernetes, Vault, Nginx Proxy Manager, Shell Script |
| `mobile` | React Native, Expo, iOS, Android, Swift, WebView, Push Notification |
| `tools` | Chrome Extension, Google Sheet, n8n, Swagger, OpenAPI, Claude Code, Bash, Automation |
| `languages` | TypeScript, JavaScript, PHP, Python, Java, Swift, Ruby, Go, Rust, SQL, Bash |

For `cloud`, see "Cloud domain tags" below; that list takes precedence.

### Step 5: Derive skill levels
For each (domain, tag) pair, collect **every** project that has this tag — no sampling, no truncation. Then:
- Set `projects` = the complete array of those project ids (strings only) — ALL of them
- Set `project_count` = `projects.length` exactly — this is the source of truth, not a separate estimate
- Derive `level` from `project_count` and the statuses of the matched projects:
  - `expert`: `project_count` ≥ 5, and ≥1 is Production or In Progress
  - `proficient`: `project_count` 2–4, or `project_count` = 1 with Production status
  - `familiar`: `project_count` = 1, status is Archived / Prototype / Completed only

### Step 6: Derive years_of_experience
Not derivable reliably from CLAUDE.md — use hardcoded value `8` (update manually if needed).

### Step 7: Build profile.summary and linkedin fields
Synthesize from all `技術亮點` texts:
- `profile.summary` (EN): 3–5 sentence paragraph covering top domains, key technologies, and scale
- `profile.summary` (ZH): same content in Traditional Chinese
- `linkedin.about` (EN): LinkedIn-optimized About section, 3–5 sentences, first-person, action verbs
- `linkedin.about` (ZH): LinkedIn「關於」欄位，繁體中文，3–5 句，第一人稱

### Step 7b: Build profile.highlights and profile.key_skills
These two fields drive the **homepage hero section** (`components/home/HeroSection.tsx`) — it renders `highlights` as a bulleted list and `key_skills` as a row of tag chips directly below `profile.name`, above the CTA buttons. Both must exist in every regenerated `meta-{en,zh}.json` — if this step is skipped, the hero silently falls back to nothing rendering (TypeScript requires the field) or a build error, and a manual homepage-copy pass (like the one that established this field) gets silently reverted next run.

**`profile.highlights` — 5 to 6 bullets, one fact per bullet:**
- Cover, in this rough order: (1) years of experience + breadth across domains + total project count, (2) core tech stack specialty + a concrete scale number from client work (e.g. "500+ engineers") + mobile work, (3) AI/LLM work (currently: RAG on on-prem LLMs with reranking and evaluation), (4) the single most distinctive personal/side project story (currently: solo-run k3s HA cluster, documented as a series), (5) a second distinctive story if one exists (currently: the live GitLab CVSS upgrade), (6) personal tooling built with Claude Code.
- **Source material**: synthesize from `profile.summary`, `linkedin_about`, AND any blog series in `content/blog/` (e.g. the k3s and GitLab series overviews) — these often contain sharper, more specific framing than the CLAUDE.md-derived summary alone. Prefer a concrete, distinctive detail (a number, a named technology, a specific incident) over a generic claim.
- **Length: each bullet must fit on one line at the hero's rendered width** (roughly 90 characters for EN, ~45 characters for ZH, at the site's default viewport) — the hero is above-the-fold real estate shared with the CTA buttons; a bullet that wraps to 2–3 lines pushes the CTAs below the fold across all 6 bullets combined. When editing existing bullets, always re-render and screenshot the homepage (see `run` skill / Playwright) to confirm the CTA buttons (`View Products` / `Read the Blog` / `Contact`) are still visible without scrolling at ~1280×900.
- Do not just re-paste sentences from `profile.summary` — that paragraph is prose meant to flow; a highlight bullet needs to stand alone and read as a punchy, self-contained claim.

**`profile.key_skills` — 5 or 6 short tags, not sentences:**
- Format like `"Node.js / NestJS"`, `"Kubernetes (k3s)"` — a tech name or two related ones joined by `/`, never a phrase or clause.
- Pick the most representative technologies across the top domains by `project_count` (see `domains-{en,zh}.json`), prioritizing ones that also appear in `linkedin.skills_list`.
- Same entries in the same order in both files. Keep product names as-is; translate only generic words (`On-Prem LLM` → `地端 LLM`).

### Step 8: Build linkedin.skills_list
Take all tags, sort by:
1. Tags appearing in `featured: true` projects first
2. Then by project_count descending
Take top 20.

### Step 9: Build linkedin.experience_highlights
For each domain with ≥3 projects, write one bullet:
- EN: First-person, action verb, mention key projects by name, include scale/impact if available
- ZH: 第一人稱，動作動詞，提及關鍵專案名稱，盡量帶規模與成果數字

### Step 10: Write split files
Write to `tech-profile/` under the current working directory:

1. `tech-profile/projects/<hash>.en.json` and `<hash>.zh.json` for each project (only new/changed ones on incremental runs)
2. `tech-profile/domains-en.json` and `domains-zh.json`
3. `tech-profile/tag-index-en.json` and `tag-index-zh.json`
4. `tech-profile/product-groups-en.json` and `product-groups-zh.json`
5. `tech-profile/meta-en.json` and `tech-profile/meta-zh.json` — **not** a single `meta.json`. `lib/data/loaders.ts` imports these as two separate per-language files; each contains that language's `meta` + `profile` + `linkedin` blocks. No `id_map` field — nothing in the codebase consumes it.

**`meta-{en,zh}.json` structure:**
```jsonc
{
  "meta": { "generated_at", "source_version", "total_projects", "schema_version": "2.0", "lang": "en" },
  "profile": { ...same as before... },
  "linkedin": { ...same as before... }
}
```

Use 2-space indentation. Ensure valid JSON (no trailing commas, no comments).

### Step 10.5: Regenerate `lib/data/projects.ts`
Next.js static export requires literal, non-dynamic `import` statements — there is no glob/dynamic loader over `tech-profile/projects/*.json`. `lib/data/projects.ts` is a hand-maintained file with one explicit `import` line per project per language, plus `projectsEn`/`projectsZh` maps keyed by hash, plus the `getFeaturedProjects`/`getAllProjects`/`getProject` helpers.

After writing/updating project files in Step 10, regenerate this file in full: preserve every existing entry (unless its project row was removed from `projects-list.md` or flipped to Active ❌), add an import + map entry for every new project, and update entries whose content changed. Keep the existing file's structure and the three helper functions' signatures unchanged. If you skip this step, new/changed projects exist in `tech-profile/` but are invisible on the live site.

### Step 10.6: Sync `lib/skills/hierarchyConfig.ts`
The `/skills` page does **not** render tags dynamically from `tech-profile/domains-*.json` — it reads a hand-maintained `categoryConfigs` array (plus `languageSkills`) in `lib/skills/hierarchyConfig.ts`. Any tag not listed there is silently dropped from the skills page and the 3D skill map, even though it's correctly present in the generated JSON.

After Step 10, diff the full set of tags in `tech-profile/tag-index-en.json` against every tag listed in `categoryConfigs[].skills` and `languageSkills`. For every tag present in the tag index but missing from the config:
- Decide whether it's a real, distinct skill worth surfacing (e.g. `Longhorn`, `etcd`, `Grafana`, `kube-vip`, `CloudNativePG`) or noise not worth a dedicated leaf node (one-off deployment details, generic terms like `HTML`/`JSON`/`Database`, or version-suffixed variants of an already-listed tag like `Laravel 8` vs `Laravel`).
- For genuine missing skills: add to the most appropriate existing category under the correct `domainId` (e.g. new k3s/Longhorn ecosystem tags → `do-obs`/`do-container` under `devops`), or add a new category if none fits — do not force-fit unrelated tags into an existing category.
- If a missing tag turns out to be a near-duplicate of an already-configured tag (different casing/spelling/spacing of the same technology) that Step 3d's synonym table didn't already catch, that's a gap in the table, not just in this file: add the pair to the **canonical synonym table in Step 3d** so the next run normalizes it at the source, and also add the current raw tag-index string alongside its canonical form in `categoryConfigs[].skills` here (since this run's `tag_index` was already generated before the table update takes effect). Version-suffixed variants (`Laravel 8`, `.NET 6`, `React 19`) are not near-duplicates — add the exact-string variant to the same category as the base skill instead.
- For deliberate omissions (noise), leave them out — this is a curation step, not an exhaustive dump. Use judgment; when unsure, prefer including a skill over silently dropping it, since dropping is what caused this gap in the first place.
- Do not remove or restructure existing category entries; this step is additive only.

### Step 11: Report results
```
✅ Tech profile JSON generated (split-file format)
- Projects: N total, M updated (skill_version: X.Y)
- Unique tags: T
- Domains: [frontend, backend, ai_llm, ...]
- hierarchyConfig.ts: K new skills added, J deliberately omitted (list a few examples of each)
- tech-profile/ → <absolute path>
  ├── meta-{en,zh}.json
  ├── domains-{en,zh}.json
  ├── tag-index-{en,zh}.json
  ├── product-groups-{en,zh}.json
  └── projects/ (N×2 files)
- lib/data/projects.ts → regenerated (N entries)
- lib/skills/hierarchyConfig.ts → updated
```

---

## Domain IDs and Labels

| id | EN label | ZH label | icon |
|----|----------|----------|------|
| frontend | Frontend | 前端開發 | 🖥 |
| backend | Backend | 後端開發 | ⚙️ |
| ai_llm | AI / LLM | AI / 大型語言模型 | 🤖 |
| database | Database | 資料庫 | 🗄 |
| devops | DevOps / Infrastructure | DevOps / 基礎架構 | 🚀 |
| cloud | Cloud Services | 雲端服務 | ☁️ |
| mobile | Mobile | 行動應用 | 📱 |
| tools | Tools & Automation | 工具與自動化 | 🔧 |
| languages | Languages | 程式語言 | 💻 |
| other | Other | 其他 | 📦 |

### Cloud domain tags
Tags that belong to `cloud` (remove from `other`/`mobile`/`ai_llm` if present):
`Firebase`, `Firebase Admin`, `Firestore`, `Firebase FCM`, `Firebase Hosting`,
`Azure AD`, `Azure OpenAI`, `Azure Functions`,
`Google Cloud Storage`, `Google Maps`, `Google Sign-In`, `Gmail API`, `Google Maps Geocoding API`,
`Serverless`, `Self-Hosted`

## Status Translation

A project whose CLAUDE.md says "In Progress" is normally already live and only gets small features or maintenance. Output it as `Production` / `正式上線` unless the user says it has not launched.

| EN | ZH | badge |
|----|----|-------|
| Production | 正式上線 | [P] |
| In Progress | 開發中 | [IP] |
| Maintenance | 維護中 | [M] |
| Side Project | 個人專案 | [S] |
| Archived | 已封存 | [A] |
| Prototype | 原型 | [Proto] |
| Completed | 已完成 | [C] |

## Notes
- Read CLAUDE.md files in parallel batches of up to 10
- Write project files in parallel batches; write index files after all projects are done
- Skip malformed CLAUDE.md files, log warning, continue
- EN file: translate all Chinese description/summary text into natural English
- ZH file: `name` and `description` must be Traditional Chinese — translate when `one_line_description` is English, never copy the EN text; otherwise use `one_line_description` as-is; translate domain/status labels using tables above
- `featured: true` projects are marked with `"featured": true` in the JSON — do NOT add ⭐ emoji inside JSON strings
- Always overwrite index files (domains, tag-index, product-groups, meta) on each run; project files are only rewritten when changed
- The old `tech-profile-en.json` / `tech-profile-zh.json` monolith files are superseded by `tech-profile/` — do not generate them
- The `linkedin_about` field must be copy-paste ready — no placeholders, no markdown formatting, plain text only
- **`profile.highlights` and `profile.key_skills` feed the homepage hero directly** (see Step 7b) — never omit them, never regenerate them as filler/placeholder text, and never change their rendering length constraint without re-checking `components/home/HeroSection.tsx` with a screenshot. If re-running this skill after the homepage copy was manually tuned, treat the existing bullets as the baseline to refine, not to silently discard.
- `tag_index` must be sorted by `project_count` descending
- `projects` array sorted by: status priority (Production first) then alphabetically by name
- `domains` array ordered per the domain IDs table above (frontend → backend → ai_llm → database → devops → cloud → mobile → tools → languages → other)
- **Privacy**: no output field may name a client, company, brand, or internal project code. This applies to ALL projects. Known sensitive names are listed in `.claude/privacy-blocklist.local.md`.
- **Grouping**: `product_groups` is additive — individual projects still appear in `projects[]`. `product_groups` gives the consumer a product-level view for portfolio/resume rendering.
