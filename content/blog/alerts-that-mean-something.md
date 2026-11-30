---
title: "Alerts That Mean Something"
slug: "alerts-that-mean-something"
author: "Jason Chen"
publishedAt: "2026-11-26"
excerpt: "A pager that cries wolf teaches you to ignore it. Here’s what I changed, rule by rule, and the one noisy alert I kept on purpose."
tags: ["Kubernetes", "K3s", "DevOps", "Site Reliability", "Self Hosting"]
sourceUrl: "https://jason-chen-0604.medium.com/alerts-that-mean-something-dc5c3e5a3293"
coverImageUrl: "https://miro.medium.com/v2/resize:fit:1400/1*Sc7szG1I6hcnQBWXMYeLrw.png"
series: { name: "k3s-day2", part: 6 }
---

*Running Production Solo — k3s Day 2 · #6 — A pager that cries wolf teaches you to ignore it. Here’s what I changed, rule by rule, and the one noisy alert I kept on purpose.*

![](https://miro.medium.com/v2/resize:fit:1400/1*Sc7szG1I6hcnQBWXMYeLrw.png)

*Both rewrites went from three false alarms a week to none, on the same seven days of data.*

> *Running Production Solo — k3s Day 2 · #6 ｜ Main series:* [*Running Production Solo — Series Overview*](https://jason-chen-0604.medium.com/running-production-solo-my-k3s-high-availability-journey-series-overview-185da0289ace) *｜ Day 2 overview:* [*Running Production Solo — k3s Day 2: Series Overview*](https://jason-chen-0604.medium.com/running-production-solo-k3s-day-2-series-overview-c5c07031baf2) *｜ Prev:* [*Tuning Leader Election Until It Stops Panicking*](https://jason-chen-0604.medium.com/tuning-leader-election-until-it-stops-panicking-f7662ed6d85a) *｜ Next:* [*Guardrails for the Only Person on Call*](https://jason-chen-0604.medium.com/guardrails-for-the-only-person-on-call-6fba1d18f921)

## TL;DR

I run about twenty **Grafana alert rules** on a cluster with one person on call. Most of my rewrites weren’t about catching more. They were about making each alert stop firing for things that fix themselves, **stay firing** for things that don’t, and **still reach me** when the monitoring itself is down. Backtesting each change against past data is what kept me honest.

## The Fire Alarm That Goes Off Every Time Someone Makes Toast

Every office has one. The alarm sounds on Tuesdays when someone toasts bread, and within a month nobody leaves the building when it rings. Then one day there’s a real fire, and the alarm is doing its job perfectly while the people are doing theirs.

My toaster was a rolling deploy. A busy release put a pile of new pods into Pending for a minute, and my “pods are stuck” alert went off like it was the end of the world.

## The Fix, in One Sentence

For every alert, I asked three questions: what harmless thing makes it fire, what real thing makes it stay quiet, and what happens if the monitoring itself dies.

## Quick Start: Backtest a Rule Before You Ship It

The single most useful habit I picked up was running every new alert expression against the last two weeks of data before turning it on. This returns how many 10-minute points your expression would have been firing. Replace the query with yours, and point `PROM` at your Prometheus.

```
PROM=http://localhost:9090
Q='count(kube_pod_status_phase{phase=~"Pending|Unknown"} == 1) or vector(0)'
curl -s "$PROM/api/v1/query_range" \
  --data-urlencode "query=$Q" \
  --data-urlencode "start=$(date -d '15 days ago' +%s)" \
  --data-urlencode "end=$(date +%s)" \
  --data-urlencode "step=600" \
  | jq '[.data.result[].values[] | select(.[1] | tonumber > 0)] | length'
```

If the number is bigger than the number of real incidents you remember, the rule is noisy. If it’s zero and you remember an incident, the rule is blind. I use this pattern for CronJob failures, and it’s a good one to copy:

```
count(
  (kube_cronjob_status_last_schedule_time > kube_cronjob_status_last_successful_time)
  and on(namespace, cronjob) (kube_cronjob_status_active == 0)
) or vector(0)
```

## How It Actually Went

I added alerts in layers over three months, each one after something went wrong. That’s the honest version: none of this was a design. It was a list of things I wished I’d been told about.

The first version of the stuck-pod alert was `Pending + Failed + Unknown > 3`. It looked sensible. It lasted until the first big rollout.

## Pitfall 1: The Alert That Fired on Releases and Missed the Real Problem

Rolling out a large change creates a burst of new pods that sit in Pending for a minute or two. That alone could push the count over 3. In a seven-day backtest, the old rule had fired three times, all of them rollouts.

Worse, it had missed something real. A pod had been stuck in a Failed state for about two days, and the count never went over the threshold, because failed pods left by finished Jobs already inflated the baseline by two. The alert was loud when nothing was wrong and quiet when something was.

The rewrite counts pods that are still Pending or Unknown **after 15 minutes**, plus Failed pods that no Job owns. On the same seven days it fired zero times for rollouts, and on the backtest it flagged that stuck pod continuously, from the day it appeared until it was cleaned up.

## Pitfall 2: The Alert That Wouldn’t Stop Ringing

A different rule, the one watching my Vault backup job, used the number of failed Jobs. During a routine health check I noticed that a couple of CronJobs were succeeding every cycle, yet `kubectl get pods` still listed old Error pods beside them. They were just the history Kubernetes keeps, three failed Jobs deep by default.

Any rule built on “failed Jobs greater than zero” would keep firing long after the problem was gone. I checked all fifteen of my rules for the pattern and found exactly one that used it. I rewrote it as the expression in the Quick Start: the latest schedule is newer than the latest success, and nothing is running. When the next run succeeds, the alert clears on its own.

The same day I added an equivalent rule for the production application CronJobs, with a 10-minute wait so a single failure of a five-minute job doesn’t page me. Its blind spot is a CronJob that has never succeeded, since that has no success timestamp to compare. I’d rather know that than assume it’s covered.

## Pitfall 3: Twelve Seconds of Yellow

On Oct 22 an Elasticsearch cluster outside k3s failed to elect a master for about eight hours, and I found out afterwards. So I deployed an exporter and wrote an alert for “cluster not green”. A week later, it fired because Kibana rolled over an internal index, and Elasticsearch spent twelve seconds yellow while it assigned the replica.

The fix was an inner `max_over_time` over two minutes, so a blip doesn't count unless it lasts. On a seven-day backtest the old condition had three false alarms and the new one had none. There's a trap in the other direction: after deploying the exporter or renaming its job, the ten-minute subquery runs over empty history and fires, so I pause the rule for ten minutes first.

Even tuned, it still reached Teams three times in a week (Nov 18, Nov 23, Nov 24). I don’t know that any of those were false. What I knew was that Teams was too loud a channel for it, so on Nov 24 I moved it to email. Changing where an alert goes is a legitimate way to tune it.

## Pitfall 4: The Monitor Failed and Nobody Noticed

On Nov 7 the cluster had a long outage (the story of the second article in this series). Prometheus runs inside the cluster, as a single replica, and it was on the node that went dark. Grafana sits outside, so it survived, and at 18:41 all fifteen of my rules went into an **Error** state at once.

The warning did reach Teams. I confirmed it two days later. But it arrived once, the repeat interval on those rules was twelve hours, and nobody acted on it for about three and a half hours. A rule in Error says “I can’t tell”, and my setup was treating that as quieter than “it’s fine”.

The fix was a dedicated rule, M1, in its own group: no apiserver series answering for three minutes means alert. It treats both “no data” and “query error” as Alerting, and it repeats every hour. It’s deliberately the one rule whose entire job is to notice that the others can’t.

## Pitfall 5: The Incident None of Them Would Have Caught

The Nov 14 incident exposed a different gap. A k3s process on one node had exited after losing its lease (the previous article), then the node slid into a state where pods were Running but not Ready. My rules covered Pending, Failed and Unknown. None of them watched storage latency, and none of them noticed Running-but-NotReady.

So on Nov 16 I added four rules. Storage write latency over 100 ms for ten minutes; five or more pods Running but not Ready for five minutes; load per core over 3 for half an hour; and a restart detector for the k3s process, based on its start time changing. Each was backtested over 15 days. The Running-but-NotReady rule fired only on the two real incidents, Nov 7 and Nov 14. The restart detector fired only on Nov 14, twice.

I tried a more obvious signal for the load rule first, the number of blocked processes, and dropped it. During the incident it read only 3.7, because it counts processes, not the threads that were actually stuck.

## What I Can’t Prove

A backtest tells you a rule would have behaved on past data. It doesn’t tell you the next failure looks like the last one. All four of the Nov 16 rules were shaped by a single incident.

There are known holes. The restart detector can’t see a whole-machine reboot, because the metric disappears while the machine is down. The rule group runs every 600 seconds, so detection takes roughly ten to twenty minutes, which is no use for anything that needs a reaction in two.

And I’m knowingly running a noisy alert. The storage latency rule fired 11 and 15 times across the two slow nodes in its backtest, so it will ring almost daily until the underlying disk is fixed. I kept it because the problem it reports is real and I’d rather see it than hide it, and I plan to move the threshold to 60 ms when the disk improves. I haven’t counted how often it has fired since Nov 16, so I can’t tell you whether it has already taught me to ignore it.

## Under the Hood

```
+--------------------------+----------------------------------------+--------------------------------------+
| Rule                     | What it watches                        | Why it stays quiet, and where it     |
|                          |                                        | goes blind                           |
+--------------------------+----------------------------------------+--------------------------------------+
| Stuck pods (R7)          | Pending or Unknown for over 15 min, or | Rollouts no longer trip it. Job      |
|                          | Failed with no owning Job              | leftovers no longer inflate it.      |
|                          |                                        | 7-day backtest: 3 false alarms to 0. |
+--------------------------+----------------------------------------+--------------------------------------+
| CronJob failed (V2, R9)  | Latest schedule newer than latest      | Clears itself on the next good run.  |
|                          | success, nothing running               | Blind to a CronJob that has never    |
|                          |                                        | succeeded.                           |
+--------------------------+----------------------------------------+--------------------------------------+
| Elasticsearch not green  | Health status, with a 2-minute grace   | A 12-second yellow no longer fires.  |
| (E1)                     | inside a 10-minute window              | Moved from Teams to email on Nov 24  |
|                          |                                        | for being too frequent.              |
+--------------------------+----------------------------------------+--------------------------------------+
| Monitoring itself (M1)   | No apiserver series for 3 minutes; no- | Repeats hourly, in its own group.    |
|                          | data and query errors both alert       | Tells you something is wrong, not    |
|                          |                                        | what.                                |
+--------------------------+----------------------------------------+--------------------------------------+
| Disk latency (R10)       | System-disk write latency over 100 ms  | Expected to ring almost daily until  |
|                          | for 10 minutes                         | the disk is fixed. Kept on purpose.  |
+--------------------------+----------------------------------------+--------------------------------------+
| Running, not Ready (R11) | 5 or more pods Running but not Ready   | 15-day backtest hit only the two     |
|                          | for 5 minutes                          | real incidents. Rules shaped by one  |
|                          |                                        | incident.                            |
+--------------------------+----------------------------------------+--------------------------------------+
| Node load (R12)          | Load per core over 3 for 30 minutes    | Chosen over blocked-process count,   |
|                          |                                        | which read 3.7 during the incident.  |
+--------------------------+----------------------------------------+--------------------------------------+
| k3s restarted (R14)      | Process start time changed in the last | Caught 08:44 and 09:05 on Nov 14.    |
|                          | 15 minutes                             | Blind to a whole-machine reboot.     |
+--------------------------+----------------------------------------+--------------------------------------+
```

## Where This Leaves Me

If I had to pick one idea, it’s that an alert has two lifetimes. It has to start at the right moment, and it has to end at the right moment, and I’d only been thinking about the first. Half of my rewrites were about the second: clear when the cause is gone, not when someone deletes the evidence.

The other half was about trust. An alert that cries wolf doesn’t just waste time. It makes you slower the next time, and on a team of one, nobody can cover for that.

When did an alert last teach you to ignore it, and what did you change so it didn’t?

- GitHub: [jasonChen0604](https://github.com/jasonChen0604)
- Portfolio: [jason-chen-1cb56.web.app](https://jason-chen-1cb56.web.app/)
- LinkedIn: [jason-cj-chen](https://www.linkedin.com/in/jason-cj-chen/)
