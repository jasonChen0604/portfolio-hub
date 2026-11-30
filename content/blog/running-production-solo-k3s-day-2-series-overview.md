---
title: "Running Production Solo — k3s Day 2: Series Overview"
slug: "running-production-solo-k3s-day-2-series-overview"
author: "Jason Chen"
publishedAt: "2026-11-27"
excerpt: "What happens after the cluster is “done”: incidents, hardening by scar tissue, and the long tail of operations."
tags: ["Kubernetes", "K3s", "DevOps", "Self Hosting", "Site Reliability"]
sourceUrl: "https://jason-chen-0604.medium.com/running-production-solo-k3s-day-2-series-overview-c5c07031baf2"
coverImageUrl: "https://miro.medium.com/v2/resize:fit:1400/1*iE6GoJ0d7y9Ij_RXSFhRjg.png"
---

*What happens after the cluster is “done”: incidents, hardening by scar tissue, and the long tail of operations.*

![](https://miro.medium.com/v2/resize:fit:1400/1*iE6GoJ0d7y9Ij_RXSFhRjg.png)

*Numbered in the order I publish them. The list grows as the series does.*

The first series ended with a cluster that was built, hardened, backed up and monitored. Then it kept running, which turned out to be a different job. Nobody warns you that “done” is the point where the interesting failures start.

k3s Day 2 is the record of that job: incidents and what really caused them, fixes and what they cost, and small findings I only made by running the thing for months. Each entry is either an **Episode** (a longer incident or migration) or a **Note** (one small discovery), numbered in the order I publish them.

## #1 · Note — [LoadBalancer → NodePort: Shrinking svclb Sprawl](https://jason-chen-0604.medium.com/loadbalancer-nodeport-shrinking-svclb-sprawl-147d3c2231c1)

Every LoadBalancer service had quietly put a pod on every node. Switching to NodePort took the svclb pods from 42 to 6.

## #2 · Episode — [Three Nodes, Four Hours Fifty-Four Minutes](https://jason-chen-0604.medium.com/three-nodes-four-hours-fifty-four-minutes-9f8f272c774d)

A three-node HA cluster lost one node and still went dark for almost five hours. The hardware wasn’t the problem; three quiet defaults were.

## #3 · Episode — [The NFS Mount That Held the Cluster Hostage](https://jason-chen-0604.medium.com/the-nfs-mount-that-held-the-cluster-hostage-0e5c8a481d75)

Every RWX volume is a tiny NFS server in a pod. I tried to spread them out, then watched one dead mount freeze a kubelet for two days while the disks sat idle.

## #4 · Episode — [Your etcd Is Only as Fast as Someone Else’s Datastore](https://jason-chen-0604.medium.com/your-etcd-is-only-as-fast-as-someone-elses-datastore-9d8607cd32ec)

Two of my three etcd nodes wait on a datastore I don’t own. Every setting I tuned helped the cluster tolerate it, and none made it faster.

## #5 · Episode — [Tuning Leader Election Until It Stops Panicking](https://jason-chen-0604.medium.com/tuning-leader-election-until-it-stops-panicking-f7662ed6d85a)

Every lease I loosened bought the cluster a few more seconds of patience. Each time, the disk found the edge of it.

## #6 · Episode — [Alerts That Mean Something](https://jason-chen-0604.medium.com/alerts-that-mean-something-dc5c3e5a3293)

A pager that cries wolf teaches you to ignore it. Here’s what I changed, rule by rule, and the one noisy alert I kept on purpose.

## #7 · Episode — [Guardrails for the Only Person on Call](https://jason-chen-0604.medium.com/guardrails-for-the-only-person-on-call-6fba1d18f921)

Most of my safety rails don’t block anything. Here’s why I started with warnings, and where I built a hard wall.

## #8 · Episode — [Replacing ingress-nginx: The Plan Said 25 Seconds](https://jason-chen-0604.medium.com/replacing-ingress-nginx-the-plan-said-25-seconds-784566a58e15)

I retired a dead ingress controller with a plan that promised 10 to 25 seconds of downtime. The real number was 69, and the reasons are more useful than the plan.

## #9 · Episode — [Adding a Fourth Worker the Slow Way](https://jason-chen-0604.medium.com/adding-a-fourth-worker-the-slow-way-cffbe0a8dc05)

Adding a worker took 31 minutes of typing and two days of proving. The template left surprises, my plan got three assumptions wrong, and the disk that passed my benchmark is still slow under real writes.

---

Starting from the beginning? The original build-out is in [Running Production Solo: My k3s High-Availability Journey — Series Overview](https://jason-chen-0604.medium.com/running-production-solo-my-k3s-high-availability-journey-series-overview-185da0289ace).

---

- GitHub: [jasonChen0604](https://github.com/jasonChen0604)
- Portfolio: [jason-chen-1cb56.web.app](https://jason-chen-1cb56.web.app/)
- LinkedIn: [jason-cj-chen](https://www.linkedin.com/in/jason-cj-chen/)
