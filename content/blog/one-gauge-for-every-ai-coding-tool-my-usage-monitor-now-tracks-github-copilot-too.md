---
title: "One Gauge for Every AI Coding Tool: My Usage Monitor Now Tracks GitHub Copilot Too"
slug: "one-gauge-for-every-ai-coding-tool-my-usage-monitor-now-tracks-github-copilot-too"
author: "Jason Chen"
publishedAt: "2026-11-04"
excerpt: "Last time I built a fuel gauge for Claude Code so I’d stop running out of gas mid-sprint. Problem solved — except it turns out I’m not driving a regular car.…"
tags: ["Claude Code", "Github Copilot", "Macos", "Developer Tools", "Open Source"]
sourceUrl: "https://jason-chen-0604.medium.com/one-gauge-for-every-ai-coding-tool-my-usage-monitor-now-tracks-github-copilot-too-0fa5d55bb8c0"
coverImageUrl: "https://miro.medium.com/v2/resize:fit:1400/1*3Ap2vjD6TzyPpa5-_BXv4A.png"
series: { name: "built-with-claude-code", part: 5 }
---

> *Claude Usage Monitor series ｜ Previous:* [*I Ran Out of Gas Mid-Sprint With Claude Code, So I Built It a Fuel Gauge*](https://jason-chen-0604.medium.com/i-ran-out-of-gas-mid-sprint-with-claude-code-so-i-built-it-a-fuel-gauge-e84f07a0503f) *｜ Next: coming soon*

GitHub: [jasonChen0604/claude-usage-monitor](https://github.com/jasonChen0604/claude-usage-monitor)

Last time I built a fuel gauge for Claude Code so I’d stop running out of gas mid-sprint. Problem solved — except it turns out I’m not driving a regular car. I’m driving a hybrid with two separate tanks, and the second one (**GitHub Copilot**) was still running completely blind.

Same story as before: GitHub shows you Copilot’s AI-credit usage somewhere in Settings → Billing, but nobody checks a billing page mid-flow. So **Claude Usage Monitor v0.5.0** adds Copilot tracking right next to Claude’s — same popover, same menu bar, same glance.

![](https://miro.medium.com/v2/resize:fit:1400/1*3Ap2vjD6TzyPpa5-_BXv4A.png)

*GitHub Copilot and Claude usage cards side by side in the popover*

## The fix, in one sentence: one gauge, two tanks

Claude Usage Monitor already stored usage data in a **provider-agnostic schema** — that was the whole point of the design in article one. v0.5.0 is where that design finally gets tested against a second, very different provider, and a few assumptions from the original build turn out not to hold.

## Quick Start

If you’re already running the app, updating gets you Copilot support automatically — there’s no separate install.

```
# Prerequisite: the official GitHub CLI, logged in with a Copilot seat
brew install gh
gh auth login

# Update Claude Usage Monitor to v0.5.0+ (download from Releases)
# https://github.com/jasonChen0604/claude-usage-monitor/releases

# Open the popover, click the gear icon, and turn on
# "Track GitHub Copilot usage" - no token to paste, gh handles auth
```

If you’re on multiple GitHub accounts, there’s an optional **gh account** field in Settings — point it at the account whose Copilot seat you want tracked, independent of whatever `gh auth switch` happens to be active in your terminal that day.

## Three things that didn’t go the way I planned

## Trap one: the “official” endpoint that doesn’t work for my seat

My rule from article one was simple: only use what the vendor documents. So I started with GitHub’s actual documented billing endpoints — `ai_credit/usage` and `premium_request/usage`. First call came back `404`, missing the `user` scope on my token. Fixed the scope, authorized again — now it returned `400 Unable to get billing usage data`.

Turned out the 400 wasn’t a bug on my end. My Copilot seat is **provided by my employer’s organization**, not a personal subscription — and those documented per-user billing endpoints only return data for individually-billed accounts. An org-assigned seat has no personal billing record to query. The documented path simply doesn’t apply to a large chunk of actual Copilot users.

What does return my quota — plan, credits used, entitlement, reset date — is `GET https://api.github.com/copilot_internal/user`, the same endpoint Copilot's own editor extensions call. It's **not documented**, so GitHub could change or remove it without notice. I'm being upfront about that trade-off in the docs rather than pretending it's the same situation as Claude's prohibited endpoint — this one isn't flagged as off-limits for third-party use, it's just unofficial. I isolated it in its own module and marked it `shortcut:` in the source, so it's a one-file swap if GitHub ever ships a real public API for this.

## Trap two: the GUI app that forgot where `gh` lives

First local test, Copilot’s card in the popover just stayed empty — no error, nothing. Running the exact same collector logic from a terminal worked fine, which made it more confusing, not less: same code, same machine, different result depending on how it launched.

The difference was **PATH**. A terminal shell sources your `.zshrc` or `.bashrc`, which is how `gh` ends up findable in the first place (usually installed via Homebrew). A macOS app launched from Finder or Spotlight starts with none of that — it gets a minimal system PATH that doesn't include `/opt/homebrew/bin`. `std::process::Command::new("gh")` was failing to resolve the binary at all, silently. The fix was boring but necessary: check `/opt/homebrew/bin/gh` and `/usr/local/bin/gh` explicitly first, and only fall back to a bare `gh` lookup after that.

## Trap three: admitting the “unfixable” bug from article one wasn’t

This one stings a little. In the first article I wrote that multiple concurrent Claude Code sessions overwriting the same snapshot file was **“inherent to using a per-render statusline callback… not a bug in this app’s logic.”** Mostly true — except I’d stopped one step short of actually fixing what I could fix.

The snapshot file doesn’t have to be last-write-wins. While wiring up Copilot’s snapshot alongside Claude’s, I rewrote the merge logic: for the same window period, the **larger** `used_percentage` wins, since usage within a period only grows — it never resets backward. A window with a later `resets_at` replaces an older period entirely. And writes go through a temp file + rename instead of a direct overwrite, so the app never reads a half-written snapshot mid-write. The underlying limitation (no live API, no single source of truth across sessions) is still real — but "the numbers visibly jump around" turned out to be a fixable symptom of it, not an unavoidable one.

## Under the hood

```
+------------------------+------------------------------------------------+--------------------------------------------+
| Item                   | What it does                                   | Effect                                     |
+------------------------+------------------------------------------------+--------------------------------------------+
| Copilot collector      | Runs inside the app itself as a Rust module,   | Copilot gets near-live polling instead of  |
| (copilot.rs)           | not a standalone script. Shares the same poll  | depending on an external trigger the way   |
|                        | loop as the Claude reader, but throttles       | Claude's statusLine does                   |
|                        | itself to one real fetch every 5 minutes       |                                            |
|                        | minimum                                        |                                            |
+------------------------+------------------------------------------------+--------------------------------------------+
| gh binary lookup       | Checks /opt/homebrew/bin/gh and                | Works even though a GUI app launched       |
|                        | /usr/local/bin/gh explicitly before falling    | outside a shell doesn't inherit PATH the   |
|                        | back to a bare gh on PATH                      | way a terminal does                        |
+------------------------+------------------------------------------------+--------------------------------------------+
| Per-account token      | If a gh account is set, runs gh auth token     | Switching the active gh account later with |
| scoping                | --user <account> once and passes it via        | gh auth switch doesn't silently change     |
|                        | GH_TOKEN for that single call only             | which Copilot seat gets tracked            |
+------------------------+------------------------------------------------+--------------------------------------------+
| Claude snapshot        | Incoming windows merge into the existing       | Fixes the multi-session "flapping" that    |
| merging                | snapshot instead of overwriting it: higher     | the first article called an unfixable      |
|                        | used_percentage wins within the same period, a | design limitation                          |
|                        | later resets_at replaces the period, writes go |                                            |
|                        | through a temp file + rename                   |                                            |
+------------------------+------------------------------------------------+--------------------------------------------+
| --collect mode         | statusLine now runs claude-usage-monitor       | Node.js is no longer a dependency;         |
|                        | --collect (the app's own binary) instead of a  | existing installs are prompted to          |
|                        | separate Node.js script                        | reconfigure once                           |
+------------------------+------------------------------------------------+--------------------------------------------+
```

The provider-agnostic schema from article one earned its keep here: adding Copilot touched exactly one new module (`copilot.rs`) and a couple of UI tweaks for a second card. Nothing in the snapshot reader, the tray rendering, or the popover layout had to change to understand a brand-new provider with a completely different shape of data source.

## What to know before you rely on the Copilot number

- **It’s reading an undocumented endpoint.** `/copilot_internal/user` works today because it's what Copilot's own editor extensions use, but GitHub hasn't promised it'll stay stable. If Copilot tracking silently stops working after a GitHub-side change, that's why.
- **Org-provided seats are why this exists at all.** If your Copilot plan is personal and billed directly to you, the documented endpoints might actually work for you — this project just can’t assume that for everyone.
- **You need the** `gh` **CLI, installed and logged in.** No token field to fill in by hand; auth is entirely delegated to `gh`'s own stored credentials, and the app never touches or stores your token itself.
- **If you manage multiple GitHub accounts**, set the **gh account** field in Settings, since the app otherwise just uses whatever `gh` considers the default active account.
- **The merge fix helps Claude’s flapping, not Copilot’s.** Copilot only ever has one window (`credits`), so there's nothing to merge there — this fix was specifically for Claude's concurrent-session case.

## Wrapping up

The honest version of this update: one feature landed cleanly (provider-agnostic design, proven under real pressure), one feature landed with an asterisk (Copilot tracking works, but on a private endpoint I’d rather not depend on long-term), and one bug I’d called unfixable six weeks ago got fixed anyway. That last one is probably the most useful lesson here — “inherent limitation” is sometimes just “the fix I hadn’t thought of yet.”

Still MIT-licensed, still free, still no telemetry. If you’re juggling both Claude Code and Copilot subscriptions and tired of checking two separate billing pages, this is for you — and if you’ve hit the same org-seat wall with Copilot’s documented APIs, I’d genuinely like to know whether anyone’s found a cleaner way around it. Stars on GitHub are always appreciated.

---

> *Claude Usage Monitor series ｜ Previous:* [*I Ran Out of Gas Mid-Sprint With Claude Code, So I Built It a Fuel Gauge*](https://jason-chen-0604.medium.com/i-ran-out-of-gas-mid-sprint-with-claude-code-so-i-built-it-a-fuel-gauge-e84f07a0503f) *｜ Next: coming soon*

- GitHub: [https://github.com/jasonChen0604/claude-usage-monitor](https://github.com/jasonChen0604/claude-usage-monitor)
