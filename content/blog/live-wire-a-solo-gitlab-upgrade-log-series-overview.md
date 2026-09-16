---
title: "Live Wire: A Solo GitLab Upgrade Log — Series Overview"
slug: "live-wire-a-solo-gitlab-upgrade-log-series-overview"
author: "Jason Chen"
publishedAt: "2026-09-01"
excerpt: "Eight required stops, one CVSS 9.4 vulnerability, and no test environment to rehearse any of it in. This GitLab instance has been carrying production traffic..."
tags: ["Gitlab", "DevOps", "Self Hosted", "Site Reliability", "Software Engineering"]
sourceUrl: "https://jason-chen-0604.medium.com/live-wire-a-solo-gitlab-upgrade-log-series-overview-7a5ecd66d89b"
coverImageUrl: "https://miro.medium.com/v2/resize:fit:1400/1*YD8KuDtUiYvPX0MtdvUhzg.png"
---

*Eight required stops, one CVSS 9.4 vulnerability, and no test environment to rehearse any of it in.*

![](https://miro.medium.com/v2/resize:fit:1400/1*YD8KuDtUiYvPX0MtdvUhzg.png)

This GitLab instance has been carrying production traffic for three years — self-hosted, docker-compose deployment, Postgres and a container registry underneath it, real merge requests and real CI pipelines from people who don’t stop for maintenance windows. There’s no staging replica of it anywhere. There never has been.

This series is the record of moving that instance from GitLab 17.4.2 to 19.2.4 — eight mandatory version stops, one CVSS 9.4 vulnerability that forced the timeline, and no test environment to rehearse any of it in advance. Every entry follows roughly the same shape: what the actual risk was, what got checked before anything ran, and what happened when the plan met the real system.

Below is every entry, in the order things actually happened. The series is complete — seventeen parts from the first CVSS 9.4 alert to the closing retrospective.

## Part 1 — [The Plan: Upgrading a Live GitLab From 17.4.2 to 19.2.4 With Zero Test Environments](https://jason-chen-0604.medium.com/the-plan-upgrading-a-live-gitlab-from-17-4-2-to-19-2-4-with-zero-test-environments-92bbdbcb0119)

A GraphQL vulnerability with a CVSS score of 9.4 doesn’t wait for a convenient window. Mapping eight required stops with no test environment, and the one silent bug in the plan that could have quietly destroyed data instead of just breaking a build.

## Part 2 — [The Runner Audit: 43 Runners, One Column Everyone Trusts, One Wrong Answer](https://jason-chen-0604.medium.com/the-runner-audit-43-runners-one-column-everyone-trusts-one-wrong-answer-7155e795ce1c)

Forty-three CI runners, and a completely reasonable way to tell which ones were still in use — that turned out to be measuring the wrong thing entirely.

## Part 3 — [Five Runners, Five Traps: Migrating Off a Deprecated Token, One Failure Mode at a Time](https://jason-chen-0604.medium.com/five-runners-five-traps-migrating-off-a-deprecated-token-one-failure-mode-at-a-time-05b10e070f58)

Migrating five runners off a deprecated authentication token. Every single one of them failed for a different reason.

## Part 4 — [Ready the Foundation: 170GB Reclaimed and One Wrong Assumption Corrected Before the Upgrade Started](https://jason-chen-0604.medium.com/ready-the-foundation-170gb-reclaimed-and-one-wrong-assumption-corrected-before-the-upgrade-started-1e8cbe4f22b5)

The unglamorous work before any real risk starts: backup verification, disk cleanup, and a log file that was quietly growing by 9GB a day.

## Part 5 — [The Image That Wouldn’t Die: Tracing a Stuck Deletion to a Protocol-Level Lie](https://jason-chen-0604.medium.com/the-image-that-wouldnt-die-tracing-a-stuck-deletion-to-a-protocol-level-lie-fccb95a8cf35)

GitLab said the image was deleted. Three days later, it still wasn’t. The actual cause lived one layer below the application, in a handshake nobody thinks to check.

## Part 6 — [Station 1–2: The Estimation Trap](https://jason-chen-0604.medium.com/station-1-2-the-estimation-trap-9c040df45db6)

Two upgrade stations, both labeled “ordinary risk.” One finished in six minutes. The other one, by the first estimate, was going to take twenty hours.

## Part 7 — [Station 3: GitLab Behaved, I Didn’t](https://jason-chen-0604.medium.com/station-3-gitlab-behaved-i-didnt-276a0b610c32)

Zero surprises from GitLab itself. Four separate ones from sudo, shell escaping, and a grep filter that quietly ate its own output.

## Part 8 — [Station 4: The Day Before the Six Minutes](https://jason-chen-0604.medium.com/station-4-the-day-before-the-six-minutes-a8eb0c03760c)

The single riskiest step in the whole plan: swapping the database engine underneath a live instance. One full day of rehearsal turned a 30-minute official estimate into six minutes of real downtime.

## Part 9 — [Station 5–6: The Migration That Fixed Itself](https://jason-chen-0604.medium.com/station-5-6-the-migration-that-fixed-itself-e2fc743f5d33)

A migration flagged to fail before it even ran. The official advice: don’t fix it, just keep upgrading — and verifying exactly how that turned out to be true.

## Part 10 — [Station 6: The Bug GitLab Hasn’t Fixed Yet](https://jason-chen-0604.medium.com/station-6-the-bug-gitlab-hasnt-fixed-yet-68f7eebe75b8)

An intermittent 500 pointing at a column that vanished. Except it hadn’t vanished — it had just been renamed three versions earlier, and the real cause traced back to a GitLab bug that’s still open today.

## Part 11 — [Tuning the Parallelism Knob](https://jason-chen-0604.medium.com/tuning-the-parallelism-knob-3bcab19331ec)

A database setting that isn’t even in the official API sped up mid-size migrations noticeably. A 320,000-row table didn’t care.

## Part 12 — [Station 7–8: The Backup That Looked Broken](https://jason-chen-0604.medium.com/station-7-8-the-backup-that-looked-broken-2772b46c0902)

A backup file appeared on disk at a third of its usual size. The obvious read was failure. The actual answer was: it just wasn’t done writing yet.

## Part 13 — [Reaching 19.2.4: The Milestone](https://jason-chen-0604.medium.com/reaching-19-2-4-the-milestone-3d42472d4142)

Ten mandatory stations after a CVSS 9.4 vulnerability announcement, the version number that started this whole series is finally the version actually running.

## Part 14 — [Two Thousand Stalled Jobs](https://jason-chen-0604.medium.com/two-thousand-stalled-jobs-c0966dc466cc)

Ten stations into this upgrade, an unrelated number showed up in the admin panel: over 2,800 dead jobs, the oldest one six months old.

## Part 15 — [Station 11, Part 1: Three Blockers a Dry-Run Almost Missed](https://jason-chen-0604.medium.com/station-11-part-1-three-blockers-a-dry-run-almost-missed-398332ee18c9)

The plan said “just swap the image, keep the environment variables.” A dry-run found three separate reasons that assumption was wrong, stacked one on top of the next.

## Part 16 — [Station 11, Part 2: 202, Not 400 — The Image That Wouldn’t Die, Finally Does](https://jason-chen-0604.medium.com/station-11-part-2-202-not-400-the-image-that-wouldnt-die-finally-does-6ad70e363cb8)

58,818 failed requests, back in August. One API call, one month later, that finally returns what it was always supposed to.

## Part 17 — [Discipline, Not Luck](https://jason-chen-0604.medium.com/discipline-not-luck-6cc52f7e6514)

Sixteen posts, eleven stations, two CVEs, one long-standing bug — all closed. Looking back, one habit shows up in almost every single entry. This is the final entry in the series.

- GitHub: [jasonChen0604](https://github.com/jasonChen0604)

- Portfolio: [jason-chen-1cb56.web.app](https://jason-chen-1cb56.web.app/)

- LinkedIn: [jason-cj-chen](https://www.linkedin.com/in/jason-cj-chen/)
