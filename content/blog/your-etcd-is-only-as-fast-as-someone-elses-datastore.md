---
title: "Your etcd Is Only as Fast as Someone Else’s Datastore"
slug: "your-etcd-is-only-as-fast-as-someone-elses-datastore"
author: "Jason Chen"
publishedAt: "2026-11-25"
excerpt: "I tuned everything I owned. The latency barely noticed, because the disk belonged to someone else."
tags: ["Kubernetes", "K3s", "DevOps", "Site Reliability", "Self Hosting"]
sourceUrl: "https://jason-chen-0604.medium.com/your-etcd-is-only-as-fast-as-someone-elses-datastore-9d8607cd32ec"
coverImageUrl: "https://miro.medium.com/v2/resize:fit:1400/1*nxhb-exseuzX_2Q83kj75w.png"
series: { name: "k3s-day2", part: 4 }
---

*Running Production Solo — k3s Day 2 · #4 — I tuned everything I owned. The latency barely noticed, because the disk belonged to someone else.*

![](https://miro.medium.com/v2/resize:fit:1400/1*nxhb-exseuzX_2Q83kj75w.png)

*Six weeks of tuning didn’t move the line. Something underneath did, in mid-November. Windows differ between points.*

> *Running Production Solo — k3s Day 2 · #4 ｜ Main series:* [*Running Production Solo — Series Overview*](https://jason-chen-0604.medium.com/running-production-solo-my-k3s-high-availability-journey-series-overview-185da0289ace) *｜ Day 2 overview:* [*Running Production Solo — k3s Day 2: Series Overview*](https://jason-chen-0604.medium.com/running-production-solo-k3s-day-2-series-overview-c5c07031baf2) *｜ Prev:* [*The NFS Mount That Held the Cluster Hostage*](https://jason-chen-0604.medium.com/the-nfs-mount-that-held-the-cluster-hostage-0e5c8a481d75) *｜ Next:* [*Tuning Leader Election Until It Stops Panicking*](https://jason-chen-0604.medium.com/tuning-leader-election-until-it-stops-panicking-f7662ed6d85a)

## TL;DR

My three **etcd** nodes sit on a **shared VMware datastore** that other teams use too. The **WAL fsync** p99 on two of them sat around 200 to 250 ms for six weeks, against the **10 ms** etcd recommends. Every setting I own made the cluster tolerate that, and none of them made it faster. In mid-November it halved without any change of mine, and it is still about ten times over the guideline. The only fix I could point to belongs to someone else, and it’s still open.

## A Sports Car on Someone Else’s Road

You can rebuild the engine as often as you like. If the road belongs to someone else, and that someone else sends a convoy of trucks down it every morning at seven, your lap time was never yours to begin with.

That’s how etcd felt to me. Every write it accepts has to be flushed to disk before it can answer, so its speed is the speed of the slowest flush. My disk wasn’t mine. It was a slice of a datastore shared with machines I’d never see.

## The Fix, in One Sentence

I haven’t fixed it. What I have is a way to prove where the slowness lives, enough tolerance to survive it, and a number I can put in front of the people who own the disk.

## Quick Start: Is Your etcd Waiting on Its Disk?

These checks need etcd’s metrics port, which k3s only opens on the node IP if you set `etcd-expose-metrics: true` (it listens on localhost otherwise). The p99 query is the one to chart. The raw counters only give you an average since k3s last started, which is exactly how an average hides a bad tail.

```
# 1. Raw counters on a server node (average = sum / count, since k3s started)
curl -s http://127.0.0.1:2381/metrics | grep -E \
  'etcd_disk_(wal_fsync|backend_commit)_duration_seconds_(sum|count)'
# 2. No fio? A crude, average-only check. bs=2300 is roughly a WAL write
cd /var/lib/rancher/k3s/server/db
sudo dd if=/dev/zero of=dsync.test bs=2300 count=1000 oflag=dsync; sudo rm dsync.test
# 3. The better test: etcd-style fio, read the fdatasync percentiles
sudo mkdir fio-test && sudo fio --rw=write --ioengine=sync --fdatasync=1 \
  --directory=fio-test --size=22m --bs=2300 --name=etcd-check; sudo rm -rf fio-test# 4. In Prometheus: p99 over time. Guideline: WAL fsync < 10 ms, backend commit < 25 ms
# 4. In Prometheus (PromQL): p99 over time. Guideline: WAL fsync < 10 ms, backend commit < 25 ms
histogram_quantile(0.99, sum by (le, instance)
  (rate(etcd_disk_wal_fsync_duration_seconds_bucket[10m])))
```

Run the fio test at a quiet hour. It writes to the disk etcd is using, which is the point, but it’s still a live disk.

## How It Actually Went

The first sign wasn’t a metric, it was k3s dying. On Sep 28, Oct 3 and Oct 5, k3s exited on a different node each time, came back within 17 to 29 seconds under systemd, and left the nodes Ready and the pods untouched. The log before each exit told the same story: etcd answered slowly, the API server logged `Handler timeout`, the built-in controller-manager lost its leader election, and k3s shut itself down.

I’d already raised etcd’s heartbeat and election timeouts back in August, when the first series’ HA audit flagged slow disks. So this wasn’t a quorum problem. It was something in the layer underneath that I’d only ever tolerated.

## Pitfall 1: The Usual Suspects Were Innocent

My first instinct was the boring one: network or CPU. I pinged between the nodes (0.13 to 0.16 ms) and looked at etcd’s peer round-trip time (p99 under 10 ms). Both were fine, so the packets weren’t the problem.

The database wasn’t either. The real data was about 31 MiB, though the file on one node had swollen to 134 MiB after 54 days without a restart, because k3s only defragments etcd when it starts. A fat file is untidy, not slow.

That left the disk. I read etcd’s own histograms and got WAL fsync p99 of **229 ms and 199 ms** on two nodes and 39 ms on the third. Backend commit p99 was 252 to 335 ms on the slow pair. The recommendation is 10 ms and 25 ms.

## Pitfall 2: The Average Lied, and the Other Disk Was Not an Escape

My crude `dd` test came back with 5 to 10 ms per synchronous write. If I'd stopped there, I'd have called it borderline and moved on. `dd` only reports a mean, and etcd doesn't live on the mean. It lives on the worst few percent, and those were 20 to 40 times worse.

Then I tried the obvious escape: each node had a second virtual disk, so I measured both. They were identical, around 1.7 MB/s of synchronous writes. Moving etcd to the other disk would have changed nothing, because both virtual disks sat on the same datastore.

I also couldn’t tell what hardware was underneath. `ROTA=1` looks like a spinning disk, but it's just VMware's default flag, so it proves nothing.

What did prove something was Prometheus. On all three nodes, iowait and etcd’s disk latency spiked at the same moments, while my own writes stayed at 2 to 7 MB/s. A problem that hits every node simultaneously and doesn’t track my workload isn’t mine.

## Pitfall 3: Tolerance Is Not a Cure

I had three options. **A:** move the etcd disk to a faster or quieter datastore, which needs the virtualization team. **B:** loosen leader election on the controller-manager, scheduler and cloud-controller-manager (lease 30 s, renew 20 s). **C:** turn on etcd metrics, defragment on restart, and tighten kubelet image garbage collection while I was restarting things anyway. B and C were mine to do, so I did them on Oct 13.

I rolled them out one node at a time, leader last. By execution day the leader had changed from the one in my runbook, so I re-checked before every node and reordered. Each node took about five seconds to apply, and nothing went NotReady.

Defrag worked: the 134 MiB file dropped to 52 MiB. The latency did not. Thirty minutes after the last restart the WAL fsync p99 read 118 ms, 116 ms and 53 ms, the same order as before. B and C had changed how long the cluster would put up with the disk, not how the disk behaved. On Oct 23 a node’s k3s exited once more, after 882 slow-request warnings in about seven minutes. A 30-second lease wasn’t enough for that stall.

## Pitfall 4: The Clock Gave It Away

Once the metrics were in Prometheus, I could finally look at time instead of averages. The slow stretches clustered between **07:00 and 09:00**, with the WAL fsync p99 above 300 ms and peaks of 467 to 651 ms. Smaller bumps showed up around 01:00 and mid-afternoon. Two earlier large events, on Oct 10 at 07:50 and Oct 12 at 07:55, sat in the same window.

A schedule like that doesn’t come from my workload. Something else on the datastore wakes up every morning, backup, snapshot or a batch job. On Oct 22 I got a second data point from outside the cluster: an Elasticsearch cluster on a different machine failed to elect a master for about eight hours, from 01:30 to 09:30, overlapping the same slow hours. I can’t confirm they share a datastore, but I’d bet on it.

I laid out six weeks of numbers in mid-November, expecting a trend. There wasn’t one. The p99 on the two slow nodes sat at about 200 to 250 ms on weekdays and about 110 to 160 ms on weekends, with no drift in either direction, however many things I tuned in between.

## What I Can’t Prove

Why this particular datastore is slow, I can’t say. Two neighbouring VMs were suspected of heavy I/O, and in mid-November the virtualization team put an IOPS cap on them at half their peak. I couldn’t confirm when it took effect, and the nodes’ write latency still looked the same hours later.

Then the line moved without me. All three nodes got worse together on Nov 16, when the daily mean fsync time on the slow pair jumped from about 14 ms to about 36 ms. From Nov 17 it settled at roughly half the old level: p99 around 90 to 160 ms instead of 220 to 320.

My own write load didn’t fall to explain it. It crept up. That points at something underneath, and the timing sits right next to the IOPS cap, but the nodes can’t see what the storage side did, so I can’t credit the cap. The proof would be the datastore’s own latency graphs for those two days, and only the virtualization team can pull them.

## Under the Hood

```
+-------------------+------------------------------------------+-----------------------------------+
| Item              | What we did                              | Effect                            |
+-------------------+------------------------------------------+-----------------------------------+
| Diagnosis         | Read-only: WAL fsync and backend commit  | Network and CPU ruled out. Pinned |
|                   | p99, dd with oflag=dsync, ping, peer     | on the shared datastore under the |
|                   | RTT, iowait on all three nodes           | VMs.                              |
+-------------------+------------------------------------------+-----------------------------------+
| etcd timeouts     | Heartbeat and election timeouts raised   | A slow disk stops looking like a  |
|                   | in August, before any of this            | lost quorum. The disk is exactly  |
|                   |                                          | as slow.                          |
+-------------------+------------------------------------------+-----------------------------------+
| Leader election   | Lease 30s / renew 20s for controller-    | Fewer k3s exits. Not zero: one on |
|                   | manager, scheduler, cloud-controller-    | Oct 23, with 882 slow warnings in |
|                   | manager (Oct 13)                         | 7 minutes.                        |
+-------------------+------------------------------------------+-----------------------------------+
| Visibility        | etcd-expose-metrics, a ServiceMonitor,   | p99 became a number I could       |
|                   | defrag on restart (133 MiB to 52 MiB)    | chart. It also confirmed the disk |
|                   |                                          | had not changed.                  |
+-------------------+------------------------------------------+-----------------------------------+
| Plan A            | Handed to the virtualization team: move  | Still open. This is the only item |
|                   | the etcd disk to a faster or quieter     | that touches the actual latency.  |
|                   | datastore                                |                                   |
+-------------------+------------------------------------------+-----------------------------------+
```

## What Still Isn’t Fixed

As of Nov 25, the 24-hour WAL fsync p99 is about 114 ms on the two slow nodes and 49 ms on the third. That’s better than October, and still more than ten times the guideline. The morning pattern survived the improvement: 07:00 to 09:00 still produces the most minutes above 300 ms, plus smaller bumps at 01:00, 03:00, 05:00, 13:00 and 15:00. Those usually start a few minutes past the hour and last three to nine minutes. I only know the schedule, not whose job it is.

Tolerance does buy something. On Nov 24 at 05:21, one `fdatasync` on the leader took 4.22 seconds, where etcd expects about one. The leader reported a late heartbeat, another node won the election, and the term moved from 26 to 27. Nothing restarted. No k3s process has exited on its own since the planned restarts on Nov 23, and the past seven days of logs hold no lost leader election.

Plan A is still the only item that would change the latency itself, and it needs a decision from someone who doesn’t report to me. Everything on my side, the timeouts, the lease settings and the alerts, only decides how gracefully the cluster behaves while the disk misbehaves.

That has a cost, and it’s the next article. Loosening leader election buys you survival, and the price is how long the cluster takes to notice a genuinely dead component. The 30-second lease turned out not to be enough, so I went to 60.

If your etcd sits on a datastore you don’t control, what would you put in front of the people who do, to make them move it?

- GitHub: [jasonChen0604](https://github.com/jasonChen0604)
- Portfolio: [jason-chen-1cb56.web.app](https://jason-chen-1cb56.web.app/)
- LinkedIn: [jason-cj-chen](https://www.linkedin.com/in/jason-cj-chen/)
