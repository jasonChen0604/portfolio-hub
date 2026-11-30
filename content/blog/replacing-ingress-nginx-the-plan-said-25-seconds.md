---
title: "Replacing ingress-nginx: The Plan Said 25 Seconds"
slug: "replacing-ingress-nginx-the-plan-said-25-seconds"
author: "Jason Chen"
publishedAt: "2026-11-27"
excerpt: "I retired a dead ingress controller with a plan that promised 10 to 25 seconds of downtime. The real number was 69, and the reasons are more useful than the…"
tags: ["Kubernetes", "K3s", "DevOps", "Site Reliability", "Self Hosting"]
sourceUrl: "https://jason-chen-0604.medium.com/replacing-ingress-nginx-the-plan-said-25-seconds-784566a58e15"
coverImageUrl: "https://miro.medium.com/v2/resize:fit:1400/1*rTmx_Ntfyr1Pf6vEYF--aA.png"
series: { name: "k3s-day2", part: 8 }
---

*Running Production Solo — k3s Day 2 · #8 — I retired a dead ingress controller with a plan that promised 10 to 25 seconds of downtime. The real number was 69, and the reasons are more useful than the plan.*

![](https://miro.medium.com/v2/resize:fit:1400/1*rTmx_Ntfyr1Pf6vEYF--aA.png)

*My estimate for one swap, and what the stopwatch said.*

> *Running Production Solo — k3s Day 2 · #8 ｜ Main series:* [*Running Production Solo — Series Overview*](https://jason-chen-0604.medium.com/running-production-solo-my-k3s-high-availability-journey-series-overview-185da0289ace) *｜ Day 2 overview:* [*Running Production Solo — k3s Day 2: Series Overview*](https://jason-chen-0604.medium.com/running-production-solo-k3s-day-2-series-overview-c5c07031baf2) *｜ Prev:* [*Guardrails for the Only Person on Call*](https://jason-chen-0604.medium.com/guardrails-for-the-only-person-on-call-6fba1d18f921) *｜ Next:* [*Adding a Fourth Worker the Slow Way*](https://jason-chen-0604.medium.com/adding-a-fourth-worker-the-slow-way-cffbe0a8dc05)

## TL;DR

**ingress-nginx** was retired in March 2026, so I moved my cluster’s front door to **Traefik** without rewriting a single Ingress. I proved it on replayed traffic first, swapped the idle nodes, then swapped the node that carries the traffic. That last swap cost 69 seconds instead of my estimated 10 to 25, and this article is mostly about why.

## A Lock Whose Maker Has Gone Out of Business

The lock on my front door still works. The company that made it closed down in March, the last model is the one I already own, and nobody will ever cut me a new key. That is what a retired ingress controller feels like.

It got real on Oct 29, when a critical flaw in ingress-nginx turned out to be worse on my cluster than in the advisory. The controller runs on the host network, so its admission webhook was reachable from any machine on the internal network. I patched that on Oct 30 by upgrading to v1.15.1, the last release there will ever be, and switching the webhook off.

Then on Nov 19 five more nginx vulnerabilities arrived, two of them applicable to me, with no fixed version to upgrade to. I turned **HTTP/2** off in the controller, and the 26 domains I probed returned the same status codes as before. That was a bandage. The real answer was to leave.

## The Fix, in One Sentence

Run **Traefik** next to ingress-nginx, using its compatibility provider so that every existing Ingress and annotation keeps working, prove it on replayed traffic, swap the nodes one at a time, and leave the old controller switched off but intact.

## Quick Start: Record What Every Node Says Before You Change Anything

The most valuable thing I built was not the Traefik config. It was a probe that asks every ingress node about every domain, so that any change can be judged by a diff instead of a feeling. Put your domains in `hosts.txt` and your ingress node addresses in `NODES`.

```
NODES="10.0.0.1 10.0.0.2 10.0.0.3"
probe() {
  while read -r host; do
    for ip in $NODES; do
      code=$(curl -sk -o /dev/null -m 10 -w '%{http_code}' --resolve "$host:443:$ip" "https://$host/")
      echo "$host $ip $code"
    done
  done < hosts.txt
}
probe > before.txt
```

Change something, run `probe > after.txt`, then compare:

```
diff before.txt after.txt && echo "identical"
```

One more command is worth having ready. When two host-network DaemonSets swap places on the same node and ports, delete the old pod with a short grace period right after you patch in the new one. I’ll explain why below. I haven’t re-run this exact fix yet, so treat the time it saves as an estimate.

```
kubectl -n ingress-nginx delete pod <old-pod> --grace-period=5
kubectl -n traefik get pods -o wide -w
```

## How It Actually Went

On Nov 19 I installed Traefik v3.7.17 in its own namespace, on purpose as inert as possible. It was ClusterIP only, with no IngressClass, no custom resources, no load balancer and no writing back to Ingress status. k3s runs its own service load balancer and the Helm chart wants to create a default IngressClass, and either one could have quietly changed which controller owned a domain.

The check was boring, which is what I wanted. The status of every Ingress was identical before and after, nginx never restarted, and the 26 domains answered the same. Then I replayed 128 real requests at both controllers, and 123 came back identical. The five that differed were harmless: routes that had been broken and now worked, and redirect codes that changed.

I also looked at a service mesh that day and decided against it. Sidecars on roughly 170 application pods would cost an estimated 9 to 17 GB of memory, which I haven’t measured, and that would eat the headroom I need to lose a node. I also have no mTLS requirement that a mesh would solve.

## Pitfall 1: The Differences I Found Before My Users Did

I expected the annotations to be the risk, so I tested the ones people actually use: rewrites, timeouts, rate limits, cookie affinity, server-sent events, websockets. Most passed on the first try. The surprises were elsewhere.

Body size limits did nothing until I enabled `proxyRequestBuffering` on the provider. The default read timeout of 60 seconds cuts off slow large uploads, so I raised it to 900 seconds and they went through. An automated security review pointed out the cost: a long timeout weakens protection against slow-header attacks, and the cleaner fix is a separate entry point for the upload domains. I took the simple version first and the cleaner one is still on my list.

The rest were differences that made Traefik look better. nginx answered 400 or 414 for headers over about 8 KB, and Traefik lets them through. A long redirect that returned 502 on nginx, because of its 4 KB response header buffer, worked fine. Three sites had a `/matomo` path that returned 503 under nginx because an ExternalName service pointed at a raw IP, and it worked under Traefik. A migration that fixes things you didn't know were broken is a nice problem to have, but it still changes behavior someone might depend on. Rate limiting also changes its answer from 503 to 429.

## Pitfall 2: The Address That Wouldn’t Move

My cluster is fronted by one floating address held by a single node at a time, using kube-vip. The plan was elegant: swap the two idle nodes to Traefik, then move the address to one of them, then swap the last node at leisure. On Nov 20 the first two steps went perfectly, and every probe against the idle nodes and the live address matched.

Then I tried to move the address by deleting the kube-vip pod on the node that held it, expecting another node to take over. The new pod came back and re-took the lease about 22 milliseconds later, three times in a row. The leader election identity is the node name, so a pod that restarts on the same node sees itself as the current leader and simply renews. My script was built to stop after three tries, so nothing changed and no traffic was hurt.

I had three options left. I could pin the kube-vip pod away for longer than the lease, but that means editing an add-on DaemonSet and rolling the other two pods, which would also set off one of the guard warnings from the previous article. I could edit the lease holder by hand, which risked two nodes claiming the address. Or I could skip moving the address and swap in place on the node that carries the traffic. I chose that last one and estimated 10 to 25 seconds.

## Pitfall 3: Sixty-Nine Seconds

At 12:33 I patched the nginx DaemonSet to exclude the last node. Its pod started its graceful shutdown, which allows up to 300 seconds. My script then checked that ports 80 and 443 were free, saw that they were, and patched Traefik onto the node.

The check lied. I had written the remote grep with a pattern ending in `$"` inside single quotes over ssh, and the remote shell read that as a locale string, so the grep matched nothing. At 12:34:11 nginx really closed its ports and the front door went dark. Traefik's pod was stuck in Pending.

The scheduler counts the ports of a Terminating pod as in use until the pod object itself disappears, however long that takes. The ports being free on the node had nothing to do with it. My rehearsal used ports 81 and 444, so it never shared a port with nginx and never met this rule. I spent about a minute working that out, force-removed the old pod object at 12:35:17, and Traefik was ready three seconds later. Total outage: about 69 seconds.

It rhymes with Oct 30. The nginx upgrade on the same node took 3 minutes and 20 seconds, because the old pod waited out its long-connection shutdown hook, and I had written that lesson down. This time the shutdown hook wasn’t the cause, but the family is the same: **on a host-network node, the old pod’s shutdown is on the critical path**, and my estimates keep forgetting it.

## What I Can’t Prove

I can’t tell you whether any user noticed the 69 seconds. My plan listed no ingress 5xx alert before the change, a gap nginx shared. Traefik metrics weren’t scraped then, and a week later they still aren’t. What I have is 119 probe checks matching afterward and no 5xx in the three minutes that followed.

Other gaps I know about:

- The replay was 128 requests, not real users, and I didn’t test every application’s websocket or upload behavior one by one.
- Twelve domains resolve to addresses that aren’t cluster nodes, and I never confirmed whether their traffic reaches the cluster through a front proxy.
- The compatibility provider is a bridge, not a destination. My annotation debt is intact, and I haven’t checked how long it will be supported.
- The old nginx objects and backups are still in place, so rollback exists. It is per node and takes seconds to minutes, not a switch, and I haven’t rehearsed it.

## Under the Hood

```
+--------------------------+----------------------------------------+--------------------------------------+
| Stage                    | What I did                             | What to remember                     |
+--------------------------+----------------------------------------+--------------------------------------+
| Stage 0: HTTP/2 off      | Set use-http2 to false in the          | 53 listeners with http2 on became 0  |
|                          | controller ConfigMap on Nov 19.        | and 26 domains answered the same. A  |
|                          |                                        | bandage, not a cure.                 |
+--------------------------+----------------------------------------+--------------------------------------+
| Parallel Traefik         | Traefik v3.7.17 with the ingress-nginx | Existing Ingresses untouched, nginx  |
|                          | bridge provider. ClusterIP only, no    | never restarted, 26-domain probe     |
|                          | IngressClass, no load balancer.        | identical.                           |
+--------------------------+----------------------------------------+--------------------------------------+
| Replay                   | Sent 128 real requests at both         | 123 identical. The rest were routes  |
|                          | controllers.                           | that now worked and changed redirect |
|                          |                                        | codes.                               |
+--------------------------+----------------------------------------+--------------------------------------+
| Edge cases               | Large upload, SSE, websocket, header   | Body size needs                      |
|                          | and buffer limits, forged X-Forwarded- | proxyRequestBuffering. Slow uploads  |
|                          | For.                                   | needed a longer read timeout. Client |
|                          |                                        | IP kept.                             |
+--------------------------+----------------------------------------+--------------------------------------+
| Idle nodes first         | Swapped nginx for Traefik on the two   | No impact. 119 probe checks passed   |
|                          | nodes that carry no traffic.           | on each.                             |
+--------------------------+----------------------------------------+--------------------------------------+
| Node with the address    | Plan: move the floating address, then  | Moving it failed safely. The swap    |
|                          | swap. Reality: swapped in place.       | cost 69 seconds, not 10 to 25.       |
+--------------------------+----------------------------------------+--------------------------------------+
| Old controller           | Scaled to zero. Objects, IngressClass  | Rollback is per node and not         |
|                          | and backups kept.                      | instant. Never rehearsed.            |
+--------------------------+----------------------------------------+--------------------------------------+
```

## Where This Leaves Me

A week in, Traefik carries all the traffic and the old controller sits scaled to zero. I plan to delete its objects later, after asking myself again whether I’m sure, and I’ll keep its IngressClass either way because everything still refers to it.

My estimates for planned outages are what I trust least now. The probe and the diff were reliable, and my guess at the swap was not. Next time I’ll rehearse on the real ports, or I’ll put a number on the fix before I touch anything.

If you’ve swapped a host-network ingress controller on a live cluster, what did the handoff cost you that the plan didn’t mention?

- GitHub: [jasonChen0604](https://github.com/jasonChen0604)
- Portfolio: [jason-chen-1cb56.web.app](https://jason-chen-1cb56.web.app/)
- LinkedIn: [jason-cj-chen](https://www.linkedin.com/in/jason-cj-chen/)
