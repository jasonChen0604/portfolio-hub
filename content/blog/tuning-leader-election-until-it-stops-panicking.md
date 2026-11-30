---
title: "Tuning Leader Election Until It Stops Panicking"
slug: "tuning-leader-election-until-it-stops-panicking"
author: "Jason Chen"
publishedAt: "2026-11-26"
excerpt: "Every lease I loosened bought the cluster a few more seconds of patience. Each time, the disk found the edge of it."
tags: ["Kubernetes", "K3s", "DevOps", "Site Reliability", "Self Hosting"]
sourceUrl: "https://jason-chen-0604.medium.com/tuning-leader-election-until-it-stops-panicking-f7662ed6d85a"
coverImageUrl: "https://miro.medium.com/v2/resize:fit:1400/1*VU1czH1K0w_eK7YgKkqmSA.png"
series: { name: "k3s-day2", part: 5 }
---

*Running Production Solo — k3s Day 2 · #5 — Every lease I loosened bought the cluster a few more seconds of patience. Each time, the disk found the edge of it.*

![](https://miro.medium.com/v2/resize:fit:1400/1*VU1czH1K0w_eK7YgKkqmSA.png)

*Four rounds of loosening. The failure dates are the reason for each round.*

> *Running Production Solo — k3s Day 2 · #5 ｜ Main series:* [*Running Production Solo — Series Overview*](https://jason-chen-0604.medium.com/running-production-solo-my-k3s-high-availability-journey-series-overview-185da0289ace) *｜ Day 2 overview:* [*Running Production Solo — k3s Day 2: Series Overview*](https://jason-chen-0604.medium.com/running-production-solo-k3s-day-2-series-overview-c5c07031baf2) *｜ Prev:* [*Your etcd Is Only as Fast as Someone Else’s Datastore*](https://jason-chen-0604.medium.com/your-etcd-is-only-as-fast-as-someone-elses-datastore-9d8607cd32ec) *｜ Next:* [*Alerts That Mean Something*](https://jason-chen-0604.medium.com/alerts-that-mean-something-dc5c3e5a3293)

## TL;DR

When etcd stalls, anything that renews a **leader-election lease** can miss its deadline and give up. Three of my components did exactly that, in three different ways: **kube-vip**, and the **controller-manager**, **scheduler** and **cloud-controller-manager** inside k3s. I raised their timeouts in rounds, from 3 s to 10 s, from 30 s to 60 s, and the last round is the first that has gone quiet. It cost me a slower failover, and I haven’t measured by how much.

## The Coworker Who Resigns When the Wifi Drops

Picture a coworker who has to send you a “still here” message every few seconds. Miss it for ten seconds and they hand in their notice, on the spot, without asking whether the wifi is down.

That’s a leader-election lease on a slow disk. The component isn’t dead, it’s waiting on a write that hasn’t come back, and by the time it does, the component has already quit. In k3s, quitting isn’t a small gesture.

## The Fix, in One Sentence

I gave each component more time to renew its lease before it concludes it has lost, one layer at a time, and the number that finally held was 60 seconds.

## Quick Start: Which of Your Leases Are Under Stress?

These three checks tell you who holds each lease, whether anything has lost one recently, and what your server nodes are configured to tolerate. Run the log search on every server node, because each node only knows about its own exits.

```
# 1. Who holds each lease, and how fresh is the last renewal?
kubectl -n kube-system get lease -o custom-columns=\
NAME:.metadata.name,HOLDER:.spec.holderIdentity,DURATION:.spec.leaseDurationSeconds,RENEWED:.spec.renewTime
# 2. Did anything lose leadership or take k3s down? (on each server node)
sudo journalctl -u k3s --since "30 days ago" \
  | grep -E 'leaderelection lost|Failed to update lease|Main process exited'
# 3. What are the control-plane components configured for?
sudo grep -E 'leader-elect' /etc/rancher/k3s/config.yaml
```

If the second command prints `leaderelection lost` followed shortly by `Main process exited`, you have the same failure I had.

## How It Actually Went

The first symptom was small enough to dismiss. On Aug 18 the uptime monitor reported about one second of 502s on a couple of services, and then nothing. No deploy, no node condition, no pod restart, and the ingress access log had no matching requests at all. The traffic had never reached the ingress.

## Pitfall 1: Nothing Was Broken, Something Had Resigned

I ruled out the loud suspects first: no rollout, no node going NotReady, no restart in the application pods. Because the ingress log was empty for those seconds, the problem had to sit in front of it, which on my cluster means the virtual IP.

The virtual IP is held by **kube-vip**, and kube-vip elects its own leader through a lease. Its log had the line that explained everything: `Failed to update lock ... context deadline exceeded`, followed by `lost leadership, restarting kube-vip`. The default renew deadline of 3 seconds was shorter than a bad disk stall, so a brief hiccup made it fatal-restart and the VIP moved.

I raised the lease duration from 5 s to 15 s, the renew deadline from 3 s to 10 s and the retry period from 1 s to 2 s, using `kubectl set env` on the DaemonSet. It looked finished.

## Pitfall 2: The Fix That Quietly Un-Fixed Itself

Seven weeks later, on Oct 5, kube-vip had restarted between 34 and 45 times on each of the three nodes in seven days. That should have been impossible with the new values. I checked the live DaemonSet and found the values were the old defaults, 5 / 3 / 1.

The explanation was boring and a little embarrassing. kube-vip on this cluster is a **k3s add-on**, deployed from a manifest file in k3s’s server manifests directory, and k3s re-applies that file when it restarts. My `set env` edit lived only in the cluster object. When k3s restarted on the node that serves that file on Sep 28, it put the file's defaults back, and nobody noticed because nothing announced it.

The real fix was to edit the manifest file itself, with the original saved next to it, and set 15 / 10 / 2 there. Rolling the change took the VIP out for 10 to 20 seconds. I’d have taken that trade in August, if I’d known which layer I was editing.

## Pitfall 3: Raising the Number Only Moves the Cliff

The same Sep 28 to Oct 5 week had three more entries in my log. On three different nodes, k3s itself exited, each time after `leaderelection lost` in the controller-manager, and systemd brought it back within 17 to 29 seconds. The pattern was the one from the previous article: etcd slow, the API server logging `Handler timeout`, the lease renewal missing its deadline, and the process exiting.

So on Oct 13 I did the same thing for the controller-manager, the scheduler and the cloud-controller-manager. I moved them to a 30 s lease and a 20 s renew deadline, a bit above the upstream defaults of 15 s and 10 s. It worked in the sense that the exits got rarer. It stopped working on Oct 23, when 882 slow-request warnings in about seven minutes were enough to lose the lease again. That node recovered in about 50 seconds, but it recovered by restarting.

## Pitfall 4: The One That Looked Like a Timeout and Wasn’t Only That

On Nov 14 at 08:41, the same node lost its lease again. The log showed lease updates against the local API server timing out at 10 seconds each, then `leaderelection lost` at 08:41:23, and k3s exited one second later. Twenty seconds of renew deadline had room for about two of those attempts.

The exit itself was survivable. What followed wasn’t, and that hour of kubelet trouble is the story of the NFS article before the last one. What I took from it for this one was narrower: 20 seconds was too little by a margin I could now see in a log, and my earlier write-up had put the cause in the wrong place. I’d blamed a latency spike. The log said the process had resigned first.

## Choosing 60, and What It Costs

I didn’t derive 60 from a measurement. I picked the next step up because the previous one had failed on a real date, and I checked it against the rule: the lease duration must be larger than the renew deadline, which must be larger than 1.2 times the retry period. With 60 s, 40 s and the default 2 s retry, that holds with room to spare.

The cost is on the other side of the same dial. If the node holding a lease dies outright, the others now wait up to one full lease duration before one of them takes over, which is about 30 seconds longer than before. During that wait the controller-manager and the scheduler do nothing, so no new pods are scheduled and no controllers react. Running pods aren’t affected.

I did the rollout on Nov 23 at lunchtime, after the 12:00 etcd snapshot had finished: first node at 12:10, second at 12:17, third, the etcd leader, at 12:23. On each node I backed up `config.yaml`, changed six lines with `sed`, restarted k3s, and only then checked that the node was Ready, the arguments matched, and my probes were clean.

```
# on each server node, one at a time, etcd leader last
sudo cp -p /etc/rancher/k3s/config.yaml /etc/rancher/k3s/config.yaml.bak-$(date +%Y%m%d)
sudo sed -i -e 's/leader-elect-lease-duration=30s/leader-elect-lease-duration=60s/' \
            -e 's/leader-elect-renew-deadline=20s/leader-elect-renew-deadline=40s/' \
            /etc/rancher/k3s/config.yaml
sudo systemctl restart k3s
```

Nothing restarted as a side effect. The only thing that reacted was my k3s-process-restart alert, which fired once, as designed.

## What I Can’t Prove

Two days of quiet is not a result. Since the rollout, no k3s process has exited on its own, but the window is short, and the disk problem from the previous article is unchanged in kind. I also never measured how long the stalls last, so I can’t say 40 seconds is enough. I only know 20 wasn’t.

The failover cost is arithmetic from the lease settings, not a measurement. I haven’t run a drill that kills a leader node under the new values, so the “30 seconds longer” is what the configuration implies and not what I’ve seen.

And the change only covers three components. Other leader-elected pieces, such as the Postgres operator, an SMB driver and some Longhorn sidecars, restarted together on Oct 26, Oct 28 and Oct 29, and kube-vip lost one more lease on Nov 22, after its own fix. They have their own timeouts, which I didn’t touch. The five-hour check after the rollout showed no new restarts among them, which is too short to count.

## Under the Hood

```
+------------------------+----------------------------------------+--------------------------------------+
| Item                   | What I did                             | Effect                               |
+------------------------+----------------------------------------+--------------------------------------+
| kube-vip, Aug 18       | Lease 5s to 15s, renew 3s to 10s,      | Right idea, wrong layer. The next    |
|                        | retry 1s to 2s, with set env on the    | k3s restart on that node put the     |
|                        | live DaemonSet                         | defaults back.                       |
+------------------------+----------------------------------------+--------------------------------------+
| kube-vip, Oct 5        | Edited the add-on manifest k3s serves  | Survives restarts. Cost a 10 to 20 s |
|                        | (15 / 10 / 2), original saved beside   | VIP gap while it rolled. One more    |
|                        | it                                     | lost lease on Nov 22.                |
+------------------------+----------------------------------------+--------------------------------------+
| Controller-manager,    | Lease 30s, renew 20s, up from the      | Fewer exits, not none. Oct 23 and    |
| scheduler, cloud-      | upstream 15s / 10s                     | Nov 14 both lost the lease anyway.   |
| controller-manager,    |                                        |                                      |
| Oct 13                 |                                        |                                      |
+------------------------+----------------------------------------+--------------------------------------+
| Same three, Nov 23     | Lease 60s, renew 40s. Three nodes in   | No exits since. Two days of          |
|                        | 13 minutes, etcd leader last, config   | evidence. A dead leader now takes up |
|                        | backed up first                        | to 30 s longer to replace            |
|                        |                                        | (calculated, not drilled).           |
+------------------------+----------------------------------------+--------------------------------------+
| Left alone             | Postgres operator, SMB driver,         | They restarted together on Oct 26,   |
|                        | Longhorn sidecars own their own        | 28 and 29. A 5-hour check after Nov  |
|                        | timeouts                               | 23 was clean, which is too short to  |
|                        |                                        | count.                               |
+------------------------+----------------------------------------+--------------------------------------+
```

## Where This Leaves Me

Loosening a lease is a trade, and it’s an honest one: I swapped faster failover for fewer resignations, because on this cluster false alarms were more expensive than slow ones. That’s a defensible choice, but only as long as the underlying disk stays the thing nobody can change. If the datastore ever gets fixed, I’d put these numbers back down.

The part I keep thinking about is the Sep 28 overwrite. A setting I’d changed and written up had been silently reverted for a week, and the only reason I caught it was a restart counter. Which is the next problem: how do you know something has gone wrong without a human watching a counter? That’s the alerts article.

If you’ve loosened a timeout to live with a flaky dependency, how did you decide where to stop, and how would you notice that the setting had quietly gone back?

- GitHub: [jasonChen0604](https://github.com/jasonChen0604)
- Portfolio: [jason-chen-1cb56.web.app](https://jason-chen-1cb56.web.app/)
- LinkedIn: [jason-cj-chen](https://www.linkedin.com/in/jason-cj-chen/)
