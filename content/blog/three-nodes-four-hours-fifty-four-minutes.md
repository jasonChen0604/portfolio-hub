---
title: "Three Nodes, Four Hours Fifty-Four Minutes"
slug: "three-nodes-four-hours-fifty-four-minutes"
author: "Jason Chen"
publishedAt: "2026-11-24"
excerpt: "A three-node HA cluster lost one node and still went down for almost five hours. The hardware wasn’t the problem. Three quiet defaults were."
tags: ["Kubernetes", "K3s", "DevOps", "Site Reliability", "Self Hosting"]
sourceUrl: "https://jason-chen-0604.medium.com/three-nodes-four-hours-fifty-four-minutes-9f8f272c774d"
coverImageUrl: "https://miro.medium.com/v2/resize:fit:1400/1*v25C9kA8gqP7mOHLaObWQw.png"
series: { name: "k3s-day2", part: 2 }
---

*Running Production Solo — k3s Day 2 · #2 — A three-node HA cluster lost one node and still went down for almost five hours. The hardware wasn’t the problem. Three quiet defaults were.*

![](https://miro.medium.com/v2/resize:fit:1400/1*v25C9kA8gqP7mOHLaObWQw.png)

*One node went dark. Everything that had been wired to it went dark with it.*

> *Running Production Solo — k3s Day 2 · #2 ｜ Main series:* [*Running Production Solo — Series Overview*](https://jason-chen-0604.medium.com/running-production-solo-my-k3s-high-availability-journey-series-overview-185da0289ace) *｜ Day 2 overview:* [Series Overview](https://jason-chen-0604.medium.com/running-production-solo-k3s-day-2-series-overview-c5c07031baf2) *｜ Prev:* [*LoadBalancer → NodePort: Shrinking svclb Sprawl*](https://jason-chen-0604.medium.com/loadbalancer-nodeport-shrinking-svclb-sprawl-147d3c2231c1) *｜ Next:* [The NFS Mount That Held the Cluster Hostage](https://jason-chen-0604.medium.com/the-nfs-mount-that-held-the-cluster-hostage-0e5c8a481d75)

## TL;DR

On a Saturday evening, the ESXi host under one of my three k3s nodes died. vSphere HA restarted the VM on another host, which is exactly what it is supposed to do. The cluster still lost service for about **4 hours 54 minutes** across roughly 25 namespaces, and not one byte of data was lost. Three small things stacked on top of each other: a **Longhorn** setting that refused to touch pods on a dead node, **NFS share-managers** that all landed on one surviving node and froze its kubelet, and a **single Prometheus replica** that happened to live on the casualty.

## A Three-Legged Stool With String On It

A three-node cluster is sold as a three-legged stool. Lose a leg and you wobble, but you can still sit. That is the whole pitch of HA, and on paper my cluster qualified: three etcd members, three Vault replicas, volumes with at least two healthy replicas each.

What I had actually built was a stool where someone had tied the other two legs to the first one with string. The moment leg number one snapped, the string pulled the other two out from under me. Nothing in the architecture diagram showed the string. It lived in defaults: a policy value, a scheduler decision, a replica count of one.

## The Fix, in One Sentence

Change the policy that let a dead node hold volumes hostage, stop concentrating RWX storage on a single node, and find every “single” hiding inside a “three”.

## Quick Start: Four Checks You Can Run Before Your Own Bad Saturday

These are the exact checks I now run. They’re read-only except the one `patch`, which is the actual fix for the first problem.

```
# 1. What does Longhorn do with pods on a node that stops answering?
#    "do-nothing" (the old default I was running) means: nothing.
kubectl -n longhorn-system get settings.longhorn.io \
  node-down-pod-deletion-policy -o jsonpath='{.value}{"\n"}'
# 2. Let Longhorn clear Deployment/StatefulSet pods on a dead node
kubectl -n longhorn-system patch settings.longhorn.io \
  node-down-pod-deletion-policy --type=merge \
  -p '{"value":"delete-both-statefulset-and-deployment-pod"}'
# 3. Where do your RWX share-managers live? Most on one node = red flag.
kubectl -n longhorn-system get pods \
  -l longhorn.io/component=share-manager -o wide --no-headers \
  | awk '{print $7}' | sort | uniq -c
# 4. Before ANY node reboot: does fstab still describe reality?
sudo findmnt --verify
```

Check 4 looks boring. Hold that thought until the end of the timeline.

## How It Actually Went

**18:37.** The ESXi host running node A fails. Two minutes later, vSphere HA boots the VM on a different host. By design, this is a non-event. By accident, the VM came up with **both network cards set to “not connected”**, so it was powered on and completely invisible. Kubernetes marked the node NotReady at 18:38 and tainted it. etcd dropped to two of three members, still a majority, so the API server and the virtual IP stayed up the whole time. `kubectl` worked fine, which made everything that came next feel more confusing, not less.

**Around 18:40.** Pods scheduled to node B stopped becoming Ready. Not failing, just never starting.

**22:11.** A teammate noticed that services were down and started digging. That is about three and a half hours after the failure. I’ll come back to that gap, because it’s the part I’m least proud of.

## Pitfall 1: Fifty-Four Pods That Wouldn’t Die

The first thing I saw was `Terminating`. Fifty-four pods stuck on node A, forever, each one pinning a Longhorn volume. The volumes had healthy replicas on the other two nodes, but a volume attached to a pod that "might still be running" can't be attached anywhere else. **Longhorn's** `node-down-pod-deletion-policy` **was** `do-nothing`, so Longhorn was doing precisely that: nothing, politely, for hours.

Force-deleting pods on a node you can’t reach is the kind of thing that works right up until it corrupts a database. So before touching anything we checked whether node A could still be writing. The VM was reporting about 137 MHz of CPU and roughly 327 MB of active memory, with its network cards disconnected. Nothing was writing anywhere, and two nodes writing to the same volume was not a possibility.

With that settled, we force-deleted the 54 pods and changed the policy to `delete-both-statefulset-and-deployment-pod` in the same minute. Four minutes later all 54 VolumeAttachments were released and attached volumes jumped from 113 to 132. That moment is when the first real progress showed up, and it came from a setting I had never looked at because the default seemed harmless.

## Pitfall 2: A Node That Was On and Gone

Node A was still NotReady even though vSphere said the VM was powered on, which is a confusing combination to stare at. So we went one layer down: PowerCLI against vCenter, read-only, listing the VM’s network adapters. Both showed `connected=False`, and the "connect at power on" flag was off too, while the other two k3s nodes had it on.

We reconnected adapter 1. **Thirty seconds later the node was Ready and etcd was back to three members.** Less than an hour from “why won’t it come back” to root cause, and the root cause was a checkbox. I never found out whether that flag had been wrong for months or flipped during the HA restart. vCenter’s 180-day event history had no manual edit, and that question went to the VMware team.

## Pitfall 3: The Survivor That Got Buried

Node B was the part I understood least, and still do only partly. Since 18:40 it hadn’t been able to bring any new pod to Ready; readiness probes never even ran. Its CSI plugin logged a steady stream of `failed to cleanup mount point`.

Our working theory: node B had NFS mounts served by share-manager pods that lived on node A. When A vanished, those mounts hung, and a hung NFS mount can stall a kubelet. Then the unlucky part: when Longhorn rebuilt the **24 share-manager pods** for RWX volumes, the scheduler put every one of them on node B. Every RWX volume in the cluster now depended on the one node whose kubelet was stuck. The theory fits the symptoms, but it stays a theory because we never reproduced it. That investigation gets its own article next.

## Pitfall 4: The Reboot That Wouldn’t

The obvious move was to reboot node B. We did it the polite way first, through VMware Tools. **The shutdown hung for about eight minutes**, which fit the NFS theory nicely (a hung unmount blocks shutdown). At 23:17 we gave up and hard-reset it.

It came back in **emergency mode**.

The console log showed it was waiting on a disk that didn’t exist: `/etc/fstab` still had a line mounting `/var/lib/docker` from a logical volume that no longer existed, most likely deleted during an earlier containerd migration. systemd waited 90 seconds for it, gave up, and dropped into a root shell. Both worker nodes had the same dead line. They had simply never been rebooted since, so nobody knew.

Node A had survived the HA restart precisely because its fstab was clean. That was luck, not design. We fixed node C’s fstab remotely first, with a backup and no reboot, then fixed node B from the console. `systemctl reboot` did nothing, so we hard-reset once more at 23:47. At 23:51 all three nodes were Ready, and by 23:53 every Deployment, StatefulSet and DaemonSet was available, Vault was 3/3, and Longhorn began rebuilding the third replica. The cluster had been in a degraded state for 5 hours and 20 minutes, with an outage inside it that lasted 4 hours 54 minutes.

![](https://miro.medium.com/v2/resize:fit:1400/1*fEHTnXYCUCT8-rBzfV0aEg.png)

*Each failure alone was survivable. Together they weren’t.*

## Under the Hood

```
+----------------------+------------------------------------+--------------------------------------+
| Item                 | What changed                       | Effect                               |
+----------------------+------------------------------------+--------------------------------------+
| Longhorn node-down   | do-nothing ->                      | Pods on a dead node are cleared      |
| policy               | delete-both-statefulset-and-       | automatically; volumes can attach    |
|                      | deployment-pod                     | elsewhere. Not yet proven by a       |
|                      |                                    | second real failure.                 |
+----------------------+------------------------------------+--------------------------------------+
| VM network adapters  | "Connect at power on" enabled on   | A HA restart now brings the node     |
|                      | the affected node, matching peers  | back on the network.                 |
+----------------------+------------------------------------+--------------------------------------+
| VM placement         | DRS anti-affinity rule: the three  | One host failure can take out at     |
|                      | nodes must live on different hosts | most one node.                       |
+----------------------+------------------------------------+--------------------------------------+
| /etc/fstab           | Dead LV line removed on both       | Reboot no longer ends in emergency   |
|                      | workers; findmnt --verify added    | mode.                                |
|                      | to the pre-reboot checklist        |                                      |
+----------------------+------------------------------------+--------------------------------------+
| RWX concentration    | Reduce RWX volumes: single-replica | Fewer share-managers, smaller blast  |
|                      | workloads moved to RWO, one        | radius. Count dropped 58 -> 43 after |
|                      | project at a time                  | six projects.                        |
+----------------------+------------------------------------+--------------------------------------+
| Monitoring           | New "monitoring is down" rule      | Prometheus failure no longer silent. |
|                      | (evaluated every minute, repeats   |                                      |
|                      | hourly instead of every 12 hours)  |                                      |
+----------------------+------------------------------------+--------------------------------------+
```

## The Part I’m Least Proud Of

Prometheus had a single replica, and it lived on the node that died. Everything alerting on Prometheus data went quiet with it. A Grafana warning did land in Teams at 18:41, but it was one message with a 12-hour repeat interval, and nobody acted on it for three and a half hours.

I can’t honestly say monitoring “failed”. It fired once, correctly, and then it politely stopped talking. What failed was my assumption that one alert would be enough to get a human to look. Fixing that is a design problem, not a tuning problem, and it’s the subject of a later article in this series.

## What Still Isn’t Fixed

The share-manager concentration. When I tried to rebalance by remounting RWX volumes, the pods moved, but they all moved together to a different node: the concentration traveled with them. Longhorn doesn’t let you pin share-manager placement, so the real fix is having fewer RWX volumes at all. The host failure itself is also still open with the VMware team. The best I can say is that the cluster now survives the same event differently, and a second real failure is the only honest test of that.

If you had to name the one default in your own cluster that you’ve never looked at, what would be the first thing you’d check, and what would it do to you if it were wrong at 6:37 on a Saturday?

- GitHub: [jasonChen0604](https://github.com/jasonChen0604)
- Portfolio: [jason-chen-1cb56.web.app](https://jason-chen-1cb56.web.app/)
- LinkedIn: [jason-cj-chen](https://www.linkedin.com/in/jason-cj-chen/)
