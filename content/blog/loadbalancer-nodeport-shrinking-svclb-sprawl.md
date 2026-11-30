---
title: "LoadBalancer → NodePort: Shrinking svclb Sprawl"
slug: "loadbalancer-nodeport-shrinking-svclb-sprawl"
author: "Jason Chen"
publishedAt: "2026-11-24"
excerpt: "Every external LoadBalancer service was quietly taxing every node in the cluster, once per service, forever."
tags: ["Kubernetes", "K3s", "DevOps", "Site Reliability", "Self Hosting"]
sourceUrl: "https://jason-chen-0604.medium.com/loadbalancer-nodeport-shrinking-svclb-sprawl-147d3c2231c1"
coverImageUrl: "https://miro.medium.com/v2/resize:fit:1400/1*bYAgEdzZuQ-gUrju8a7ELg.png"
series: { name: "k3s-day2", part: 1 }
---

*Running Production Solo — k3s Day 2 · #1 — Every external LoadBalancer service was quietly taxing every node in the cluster, once per service, forever.*

![](https://miro.medium.com/v2/resize:fit:1400/1*bYAgEdzZuQ-gUrju8a7ELg.png)

*14 services, 42 pods whose only job was forwarding traffic that didn’t need forwarding*

> *Running Production Solo — k3s Day 2 · #1 ｜ Main series:* [*Running Production Solo — Series Overview*](https://jason-chen-0604.medium.com/running-production-solo-my-k3s-high-availability-journey-series-overview-185da0289ace) *｜ Day 2 overview:* [Series Overview](https://jason-chen-0604.medium.com/running-production-solo-k3s-day-2-series-overview-c5c07031baf2) *｜ Next:* [Three Nodes, Four Hours Fifty-Four Minutes](https://jason-chen-0604.medium.com/three-nodes-four-hours-fifty-four-minutes-9f8f272c774d)

## TL;DR

The main series ended with the cluster built, hardened, and monitored. It didn’t end with the cluster staying still — new things keep showing up, and this is the first of them. 14 external-facing `LoadBalancer` services, each one quietly spinning up its own forwarding pod (`svclb-*`) on every single node in the cluster, adding up to 42 pods whose only job was routing traffic that a much simpler mechanism could have handled. Switching to `NodePort` cut that to 6 — but only after finding out one of the ports this cluster already depended on was too low a number for Kubernetes' default range to allow.

## A Tax That Scales With Every Service You Add

k3s’s built-in `LoadBalancer` implementation (`klipper-lb`, the thing actually creating those `svclb-*` pods) works by running a small forwarding pod **on every node**, for **every** `LoadBalancer` service, regardless of whether that node is even relevant to where the traffic is going. It's a reasonable default for getting external access working with zero configuration. It's also a cost that scales linearly with how many services you expose this way — 14 external services meant 14 × 3 nodes = 42 pods that exist purely to forward packets, none of them doing anything a direct `NodePort` mapping couldn't do without a pod in the loop at all.

## The Fix, in One Sentence

Switch the external-facing Postgres, MySQL, and Mongo services from `LoadBalancer` to `NodePort` with explicitly pinned port numbers matching what was already externally exposed, so nothing on the client side has to change.

## Quick Start: Widening the Range, Pinning the Ports

The first attempt to just swap service types hit an immediate wall — Kubernetes’ default `NodePort` range is 30000-32767, and this cluster's existing external ports for Postgres and MySQL were already in the 60000s, with Mongo sitting on the standard `27017` — **below** the default range entirely, not just outside its upper bound:

```
# default range: 30000-32767
# widened: 27000-62767 (covers 27017 and the 60xxx ports)
# /etc/rancher/k3s/config.yaml on each server
kube-apiserver-arg:
  - "service-node-port-range=27000-62767"
```

Applied one server at a time, following the same rolling-restart discipline established earlier in the main series. Then, per service:

```
apiVersion: v1
kind: Service
metadata:
  name: postgres-external
spec:
  type: NodePort
  ports:
  - port: 5432
    nodePort: 6xxxx   # pinned to the exact port already in external use
```

## The One Decision Worth Explaining: Where the Range’s Floor Landed

The obvious move would have been widening the range only as far as necessary for the existing high ports — say, 40000–62767 — and leaving Mongo as a separate problem. Pulling the floor all the way down to **27000** was a deliberate choice to absorb Mongo’s `27017` as a normal member of the range rather than a special case needing its own workaround. **The alternative — remapping Mongo's external port to something inside a "reasonable" range — would have meant changing a connection string every external client already depended on**, for zero actual benefit. Widening the platform's range to fit the one real constraint was less disruptive than moving the constraint to fit the platform's default.

One service was deliberately left alone: **ingress-nginx’s own** `LoadBalancer` **on ports 80 and 443 stayed exactly as it was.** Those are standard, expected ports for HTTP/HTTPS traffic — remapping them into a high `NodePort` number would have broken the one assumption every external client and every piece of documentation makes about where a web service lives. Not every `LoadBalancer` service in a cluster needs the same treatment; the ones worth converting are the ones where the port number itself isn't part of the contract with the outside world.

![](https://miro.medium.com/v2/resize:fit:1400/1*wD7QPh_GwAGJLTna8MV4FQ.png)

*The pods that disappeared were never doing anything a route table couldn’t*

## Under the Hood

```
+---------------------------+----------------------------------------+-------------------------------+
| Item                      | Before                                   | After                          |
+---------------------------+----------------------------------------+-------------------------------+
| svclb forwarding pods      | 42 (14 services x 3 nodes)               | 6 (ingress-nginx only)         |
+---------------------------+----------------------------------------+-------------------------------+
| Total cluster pods         | 188                                      | 152                             |
+---------------------------+----------------------------------------+-------------------------------+
| NodePort range              | 30000-32767 (default)                    | 27000-62767 (widened)          |
+---------------------------+----------------------------------------+-------------------------------+
| External connection         | Unchanged — nodePort pinned to match      | Unchanged — nodePort pinned to  |
| strings (Postgres/MySQL/    | prior external port                       | match prior external port       |
| Mongo)                       |                                          |                                |
+---------------------------+----------------------------------------+-------------------------------+
| ingress-nginx (80/443)      | LoadBalancer                             | LoadBalancer — unchanged        |
+---------------------------+----------------------------------------+-------------------------------+
```

## What Actually Worked

Pinning `nodePort` explicitly to the port that was already externally exposed, rather than letting Kubernetes assign one automatically, was what made this a genuinely zero-disruption change — nothing outside the cluster needed to know anything happened. The other thing worth keeping: treating "widen the range to fit the real constraint" and "remap the constraint to fit the range" as two different options with different costs, rather than defaulting to whichever one required touching fewer lines of Kubernetes config. The second option is usually the one that looks smaller and is actually more expensive.

## Where This Still Falls Short

This shrank the pod count and removed a source of per-node overhead that would have kept scaling with every future external service. It didn’t do anything to reduce the actual number of externally-exposed database ports, which is a separate question about whether all 14 of these services need to be reachable from outside the cluster in the first place — that’s a conversation worth having, just not the one this particular change was trying to have.

Have you found a Kubernetes default that scales fine at small numbers and quietly becomes real overhead once you cross some threshold you didn’t notice you were approaching?

- GitHub: [jasonChen0604](https://github.com/jasonChen0604)
- Portfolio: [jason-chen-1cb56.web.app](https://jason-chen-1cb56.web.app/)
- LinkedIn: [jason-cj-chen](https://www.linkedin.com/in/jason-cj-chen/)
