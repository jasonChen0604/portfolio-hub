---
title: "The NFS Mount That Held the Cluster Hostage"
slug: "the-nfs-mount-that-held-the-cluster-hostage"
author: "Jason Chen"
publishedAt: "2026-11-25"
excerpt: "Every RWX volume is a tiny NFS server in a pod costume. I tried to move them around, then watched a dead mount freeze a kubelet for two days while the disks…"
tags: ["Kubernetes", "K3s", "DevOps", "Site Reliability", "Self Hosting"]
sourceUrl: "https://jason-chen-0604.medium.com/the-nfs-mount-that-held-the-cluster-hostage-0e5c8a481d75"
coverImageUrl: "https://miro.medium.com/v2/resize:fit:1400/1*7xQW9t9H3hPLAtGhl_l1-g.png"
series: { name: "k3s-day2", part: 3 }
---

*Running Production Solo — k3s Day 2 · #3 — Every RWX volume is a tiny NFS server in a pod costume. I tried to move them around, then watched a dead mount freeze a kubelet for two days while the disks sat idle.*

![](https://miro.medium.com/v2/resize:fit:1400/1*7xQW9t9H3hPLAtGhl_l1-g.png)

*Moving the pile didn’t spread it. It just changed the address.*

> *Running Production Solo — k3s Day 2 · #3 ｜ Main series:* [*Running Production Solo — Series Overview*](https://jason-chen-0604.medium.com/running-production-solo-my-k3s-high-availability-journey-series-overview-185da0289ace) *｜ Day 2 overview:* [Series Overview](https://jason-chen-0604.medium.com/running-production-solo-k3s-day-2-series-overview-c5c07031baf2) *｜ Prev:* [*Three Nodes, Four Hours Fifty-Four Minutes*](https://jason-chen-0604.medium.com/three-nodes-four-hours-fifty-four-minutes-9f8f272c774d) *｜ Next:* [Your etcd Is Only as Fast as Someone Else’s Datastore](https://jason-chen-0604.medium.com/your-etcd-is-only-as-fast-as-someone-elses-datastore-9d8607cd32ec)

## TL;DR

On Longhorn, every **RWX** volume gets its own **share-manager** pod, which is an NFS server. By the time I counted, 53 of my 80 Longhorn pods were exactly that. After the outage they were piled up on one node, my attempt to spread them just moved the pile to a different node, and a week later a dead **NFS mount** froze 31 kubelet threads for two days while the disks were nearly idle. What actually helped was having fewer RWX volumes, not cleverer placement.

## One Key, One Lock, One Building

Picture an office building where every team shares one front door. Fine, until the lock jams and nobody gets in, including the people who already had a badge. That’s roughly what a shared NFS export does to the machines that mount it.

I hadn’t set out to build that. Plenty of my volumes were created as `ReadWriteMany`, and Longhorn quietly turns each one into a small NFS server living in a pod. Multiply by fifty-odd volumes and you have fifty-odd front doors, each with its own lock, all on the same three nodes. When I counted on Nov 5, twenty-two of them were mounted by a single pod, so RWX wasn't even buying sharing.

## The Fix, in One Sentence

Stop buying RWX when RWO will do, and learn to see which nodes are mounting servers that no longer exist.

## Quick Start: Find Your Front Doors

These are the checks I run now. The last line is a last resort, and only after you’ve proven the volume and its pod are really gone.

```
# 1. Where do your RWX share-managers live? (node is column 7)
kubectl -n longhorn-system get pods -l longhorn.io/component=share-manager \
  -o wide --no-headers | awk '{print $7}' | sort | uniq -c
# 2. Which PVCs are RWX in the first place?
kubectl get pvc -A -o json | jq -r '.items[]
  | select(.spec.accessModes[]=="ReadWriteMany")
  | "\(.metadata.namespace)/\(.metadata.name)"'
# 3. On each node: NFS mounts and the server behind each one
findmnt -t nfs4 -n -o SOURCE,TARGET
# 4. Does the volume behind a mount still exist? (pvc-id from step 3)
kubectl get pv <pvc-id>
# 5. Threads stuck in D state. The -L matters: load counts threads, not processes
ps -eLo stat,wchan:30,comm | awk '$1 ~ /^D/' | sort | uniq -c | sort -rn | head
# 6. Last resort for a mount whose server is gone (try -f first, then -l)
sudo umount -f -l <mountpoint>
```

Step 5 is the one I wish I’d known to run earlier. Keep reading.

## How It Actually Went

Two days after the outage in the last article, I counted share-managers per node. Node A, the one that had died and come back, held **49** of them. Node C held 6. Node B held none. During the outage they’d all been rebuilt on node B, the node that stalled. Somewhere in the recovery they’d drifted to node A, and I have no record of when, because Longhorn doesn’t tell you.

That distribution was the same single point of failure with a different address. If node A went down, every RWX volume in the cluster would hang at once.

## Pitfall 1: “Just Move Them” Moved the Problem

My plan was simple: restart the workloads that mount RWX volumes, let Longhorn recreate the share-managers, and see where they land.

I tried it first on one QAS project with three small RWX volumes: scale the workload to zero, wait for the share-manager pods to vanish, scale back up. Three rounds. All three share-managers moved from node A to node B on every round. The workload pods themselves were on nodes C and B, so placement wasn’t following the workload.

That suggested a theory: Longhorn prefers the lighter node. The other 14 QAS namespaces, 31 volumes, were the test, scripted in batches. One namespace was skipped because a CronJob mounted the same volume.

The result was **25 on node A, 2 on node C, 31 on node B**. Theory dead. Node C, the emptiest one, barely got picked. And the pile now sat on node B, the exact node that had choked during the outage. In about half an hour I had relocated the single point of failure onto the node with the worst record.

![](https://miro.medium.com/v2/resize:fit:1400/1*BEx6_pIZoiO8ejMak5GlVQ.png)

*Same cluster, three counts. The concentration never went away; it changed address.*

## Pitfall 2: A Load Average of 37 With Idle Disks

On the 14th, node C’s k3s exited with a leader-election failure, restarted, and then the kubelet couldn’t catch up. It logged `PLEG is not healthy`, and its housekeeping loop took exactly six minutes per round. Thirty pods never came back to Ready. A second restart didn't help.

Two days later, node C’s load average was still 37. The working assumption in our incident notes was leftover processes stuck in disk IO, which a reboot would clear. The disks disagreed: await around 2 ms, idle 54–70%. Not IO.

The missing piece was the view. Plain `ps` lists processes, but load counts threads, so I re-ran it with `-eL` and found **40 threads in D state** (uninterruptible sleep): 31 kubelet threads and one kernel thread named after an NFS server. The kernel stack showed `nfs4_proc_statfs` waiting on an RPC, which is the kubelet trying to read volume stats from an NFS mount whose server wasn't answering.

I matched the server’s ClusterIP against the cluster. It belonged to a PV that no longer existed, and the pod that had mounted it was gone too. A stale, orphaned mount. The node had 38 NFS mounts against 18 servers, and one of them was dead.

`umount -f` answered "device is busy", because the stuck threads were holding it. `umount -f -l` (lazy) worked on the two mounts involved. The 31 kubelet threads let go immediately, D-state threads dropped from 40 to between 1 and 8, and load started falling from 37. One kernel thread stayed stuck on the lazily-unmounted superblock, because a lazy unmount can't cancel an RPC already in flight.

## Pitfall 3: The Cure I Didn’t Take

Longhorn has an experimental option, `rwx-volume-fast-failover`, that keeps a lease alive per RWX volume and rebuilds the NFS server elsewhere when the lease stops. On paper, it's exactly my problem.

Their own test with 60 RWX volumes showed API requests up 57% and RPCs to etcd up 54%. My etcd already had a WAL fsync p99 around 250 ms, so adding half again as much traffic to the slowest component in the cluster was a bad trade. Existing volumes also need their workloads scaled to zero to pick it up, and the docs mention rare cases where failover hangs until someone deletes the lease by hand.

I left it off. I’ll revisit it when etcd lives on faster storage or there are far fewer RWX volumes, and only after a node-failure drill that measures the failover time nobody has published.

## What I Can’t Prove

I can’t prove the stale mount caused the 14th. All I have is timing: the stuck threads start about when k3s was restarted. Why a similar exit on an earlier date recovered in about fifty seconds while this one took roughly an hour, I can’t tell from the data I have. The orphaned mount may also have been created by one of the RWX to RWO conversions around then, but I haven’t verified that.

## Under the Hood

```
+----------------------+------------------------------------+--------------------------------------+
| Item                 | What we did                        | Effect                               |
+----------------------+------------------------------------+--------------------------------------+
| Placement            | Scale-to-zero remount, 3 rounds,   | Pile moved A -> B, not spread.       |
| experiment           | then 31 volumes in batches         | Dropped as a fix.                    |
+----------------------+------------------------------------+--------------------------------------+
| Fewer RWX volumes    | QAS workloads RWX -> RWO, single   | share-managers 58 -> 43 after six    |
|                      | replica, one project at a time     | projects (40 on Nov 23). Fewer       |
|                      |                                    | servers and mounts.                  |
+----------------------+------------------------------------+--------------------------------------+
| Orphan NFS mounts    | umount -f -l on the orphan's two   | D-state threads 40 -> 1~8,           |
|                      | mounts on node C                   | load 37 falling to the low 20s.      |
+----------------------+------------------------------------+--------------------------------------+
| Alerts               | R11: Running but Not Ready >= 5    | The next stuck kubelet gets caught   |
|                      | for 5 min. R12: load per core > 3  | by symptom, not by guessing a cause. |
|                      | for 30 min                         |                                      |
+----------------------+------------------------------------+--------------------------------------+
| Deletion SOP         | Planned step: after deleting an    | Orphan mounts get caught the same    |
|                      | RWX PVC or scaling it to 0, run    | day, not two days later.             |
|                      | findmnt -t nfs4 on the nodes       |                                      |
+----------------------+------------------------------------+--------------------------------------+
| fast-failover        | Evaluated, left off                | Avoids +54% etcd RPCs on a slow      |
|                      |                                    | etcd.                                |
+----------------------+------------------------------------+--------------------------------------+
```

## What Still Isn’t Fixed

The concentration is still there. When I re-counted on Nov 23, node C had none, node B had 16 and node A had 24. Longhorn gives me no way to pin a share-manager to a node, and the RWX volume’s engine follows it wherever it goes. Every RWX volume I remove makes the failure smaller, but none of them makes it go away.

The orphan itself is gone: on the same day I matched every NFS mount on all three nodes against the existing PVs, and none pointed at a missing volume. That only proves the mounts have a PV behind them, not that none is hung.

What I haven’t built is an alert on threads stuck in D state, the signal that finally explained the 14th. R12 only watches load. And four RWX volumes have no pod mounting them at all, waiting for their owners to say whether they can go. If one of them ends up with a dead mount, I’ll know exactly which command to run first.

If one node in your cluster mounts a server that no longer exists, how long would it take you to notice, and what would be the first thing you looked at?

- GitHub: [jasonChen0604](https://github.com/jasonChen0604)
- Portfolio: [jason-chen-1cb56.web.app](https://jason-chen-1cb56.web.app/)
- LinkedIn: [jason-cj-chen](https://www.linkedin.com/in/jason-cj-chen/)
