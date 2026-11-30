---
title: "Guardrails for the Only Person on Call"
slug: "guardrails-for-the-only-person-on-call"
author: "Jason Chen"
publishedAt: "2026-11-27"
excerpt: "Most of my safety rails don’t block anything. Here’s why I started with warnings, and where I built a hard wall."
tags: ["Kubernetes", "K3s", "DevOps", "Site Reliability", "Self Hosting"]
sourceUrl: "https://jason-chen-0604.medium.com/guardrails-for-the-only-person-on-call-6fba1d18f921"
coverImageUrl: "https://miro.medium.com/v2/resize:fit:1400/1*CvinQUUxrLtVoYzf6L3cEw.png"
series: { name: "k3s-day2", part: 7 }
---

*Running Production Solo — k3s Day 2 · #7 — Most of my safety rails don’t block anything. Here’s why I started with warnings, and where I built a hard wall.*

![](https://miro.medium.com/v2/resize:fit:1400/1*CvinQUUxrLtVoYzf6L3cEw.png)

*Eighteen policies that only warn, and one identity that gets a real wall.*

> *Running Production Solo — k3s Day 2 · #7 ｜ Main series:* [*Running Production Solo — Series Overview*](https://jason-chen-0604.medium.com/running-production-solo-my-k3s-high-availability-journey-series-overview-185da0289ace) *｜ Day 2 overview:* [*Running Production Solo — k3s Day 2: Series Overview*](https://jason-chen-0604.medium.com/running-production-solo-k3s-day-2-series-overview-c5c07031baf2) *｜ Prev:* [*Alerts That Mean Something*](https://jason-chen-0604.medium.com/alerts-that-mean-something-dc5c3e5a3293) *｜ Next:* [*Replacing ingress-nginx: The Plan Said 25 Seconds*](https://jason-chen-0604.medium.com/replacing-ingress-nginx-the-plan-said-25-seconds-784566a58e15)

## TL;DR

On a small cluster, most accidents are well-meant changes made by hand or by an AI assistant. I added **18 warn-only admission policies** that explain a dangerous change at the moment it’s made, and a separate **dedicated identity** with real limits for the people who only need to deploy test systems. This is what I built and what it caught me out on.

## Some Doors Are Load-Bearing

Kubernetes will let an admin change almost anything, and from the command line a load-bearing object looks like any other. Nothing on a Secret says that every site depends on it.

AI assistants make that gap more visible. An assistant is polite, quick and completely sure of itself, and it has no way to know which doors are load-bearing unless something tells it at the moment it reaches for the handle.

## The Fix, in One Sentence

Put a sign on the dangerous doors that says what it is, why it matters and who to ask, and build a separate key, with a real lock, for anyone who only needs a few rooms.

## Quick Start: A Warn-Only Policy in One Namespace

This is the smallest useful version of the idea. It **warns and never blocks**, and only in one namespace. It’s trimmed from my real policies and I haven’t run this exact file, so use the dry-run line first. It needs Kubernetes 1.30 or newer.

```
apiVersion: admissionregistration.k8s.io/v1
kind: ValidatingAdmissionPolicy
metadata:
  name: demo-guard
spec:
  failurePolicy: Ignore
  matchConstraints:
    resourceRules:
    - apiGroups: [""]
      apiVersions: ["v1"]
      operations: ["DELETE"]
      resources: ["configmaps"]
  validations:
  - expression: "false"
    messageExpression: "'[guard] This ConfigMap is read by apps at startup, so deleting it breaks the next restart. Change it in the repo that deploys it, or ask the cluster owner first.'"
---
apiVersion: admissionregistration.k8s.io/v1
kind: ValidatingAdmissionPolicyBinding
metadata:
  name: demo-guard
spec:
  policyName: demo-guard
  validationActions: [Warn]
  matchResources:
    namespaceSelector:
      matchLabels:
        kubernetes.io/metadata.name: guard-demo
```

Save it as `guard-demo.yaml`, then try it:

```
kubectl create namespace guard-demo
kubectl apply --dry-run=server -f guard-demo.yaml && kubectl apply -f guard-demo.yaml
sleep 10
kubectl -n guard-demo create configmap probe --from-literal=a=b
kubectl -n guard-demo delete configmap probe
```

The delete still succeeds. The warning appears in the same terminal output, right where the person or the assistant is looking. The second thing worth keeping from this article is how to ask what an identity can do:

```
kubectl auth can-i create pods --subresource=exec -n <namespace> --as=system:serviceaccount:<sa-namespace>:<sa-name>
kubectl auth can-i get secrets -n <namespace> --as=system:serviceaccount:<sa-namespace>:<sa-name>
kubectl auth can-i --list -n <namespace> --as=system:serviceaccount:<sa-namespace>:<sa-name>
```

## How It Actually Went

I started from an inventory of what had already gone wrong, or nearly had. The source secret of my shared wildcard certificate had vanished on Sep 18 and the whole cluster fell back to a fake certificate. A hand-edited kube-vip had been overwritten on Sep 28. A full monitoring volume had left Prometheus empty on Aug 20.

The first batch went live on Oct 6 with 17 policies, all in warn mode. Every warning begins with the same tag, then says what the object is, why touching it is dangerous, and where the change should be made instead. It ends with the same line: ask the cluster owner if unsure.

## Why Warn and Not Deny

The obvious question is why not Deny, and the answer is boring. An admission policy sees the request, not the reason for it. A Deny broad enough to stop a mistake would also stop a legitimate fix, in the middle of an incident, at the worst possible moment.

So the policies warn, and they are set to **fail open**: if a policy itself breaks, the request goes through. A guardrail that can take down the cluster it protects is not a guardrail. The price is that the guardrail is only as good as the person or assistant who reads it.

## Pitfall 1: Policies That Looked Installed and Never Fired

After the first apply, everything looked fine. The objects existed, the bindings were there, and `kubectl apply` printed no complaints. Then I ran a smoke test that tries each protected action as a dry run, and a whole group of policies produced nothing.

The cause was a single condition. Some of my policies checked that a request had no subresource, and on a plain request that field doesn’t exist, so the expression errored. Because I had chosen fail open, the error was swallowed. A broken policy and a working policy that wasn’t triggered look exactly the same.

The fix was to test the field’s existence before comparing it, using a small ternary. The lasting lesson was bigger: with fail open there is no error message anywhere, so the **smoke test is the only detection**. Mine now expects 26 warnings and 3 deliberate silences, such as deleting a Vault pod, and I run it after every change. Also wait five to ten seconds after applying, because testing immediately makes a working policy look dead.

## Pitfall 2: A Warning That Gave the Wrong Advice

One policy warns when someone edits a Deployment by hand in an application namespace, and its message says the next CI deploy will overwrite the change. That’s true for applications. On Oct 13, while adding the Vault policy, I realized it would be wrong there: Vault is installed by Helm, not by CI, so the warning would have sent people to the wrong place.

A warning with the wrong “where to fix it” is worse than none, because it sounds confident. I excluded the Vault namespaces from that policy and gave Vault its own, the 18th. It watches the auto-unseal components and the Vault workloads, because a Vault pod that restarts sealed can’t serve the applications that depend on it.

## Pitfall 3: The Role That Quietly Meant Cluster Admin

For people who deploy test systems, I wanted a separate identity with real limits. On Oct 16 I created one. It gets the built-in edit role in test namespaces and read-only access in production. A policy applies only to this identity and does deny things: it can’t touch the shared wildcard certificate, and it can only delete test namespaces.

Then I asked the same question I ask of alerts: what harmless thing is this permission for, and what harmful thing does it also allow? The built-in edit role lets you create pods. A privileged pod with a host mount is a way onto the node, and from the node to the whole cluster.

The fix was to enforce the **baseline Pod Security** level on every test namespace. Before turning it on, I did a dry run to confirm the existing test namespaces already complied. A small controller, which runs every 30 seconds, sets the Pod Security label first and then binds the role, so a namespace never has the role without the restriction.

I checked it by acting as that identity. A new test namespace got its permissions in 9 seconds. A privileged pod was refused. Deleting a production namespace and touching the wildcard certificate were both refused. Then I deleted the test namespace.

## Pitfall 4: The Permission Check That Lied

`exec` deserves its own decision, separate from read access. It shows a container’s environment variables, and a shell in a database pod is effectively database access. So I keep it in its own role with only the exec permission, bound by the same controller, instead of folding it into a broader one.

Verifying it tripped me up. Writing the resource as `pods/exec` in `kubectl auth can-i` makes kubectl treat "exec" as a pod name, which returns a confident, wrong "no". The flag is `--subresource=exec`, which is why it's in the Quick Start.

There’s an ordering trap on the way out, too. When a controller owns the bindings, revoking access means editing the controller’s YAML first and deleting the bindings second. Do it the other way around and the controller helpfully recreates them within 30 seconds.

## What I Can’t Prove

I haven’t counted how many times a guard warning has fired, and I can’t tell you whether any person or assistant changed course because of one. The smoke test proves the policies trigger. It doesn’t prove anyone reads them.

The approach has limits by design, too:

- Admission policies only see writes that go through the API server. They can’t see reads, and they can’t see files on the nodes, which is where kube-vip got overwritten.
- Moving a policy from Warn to Deny only makes sense once it can target a specific identity, which is why the dedicated identity came first.

## Under the Hood

```
+--------------------------+----------------------------------------+--------------------------------------+
| Layer                    | What it does                           | Where it stops                       |
+--------------------------+----------------------------------------+--------------------------------------+
| k3s-guard (18 policies)  | Warns on a risky write. Message says   | Warn only, fail open. Cannot see     |
|                          | what the object is, why it is          | reads or node files.                 |
|                          | dangerous, where to change it, who to  |                                      |
|                          | ask.                                   |                                      |
+--------------------------+----------------------------------------+--------------------------------------+
| Smoke test               | Dry-runs each protected action and     | Proves a policy triggers, not that   |
|                          | expects 26 warnings and 3 silences.    | anyone reads the warning. Run it     |
|                          |                                        | after every change.                  |
+--------------------------+----------------------------------------+--------------------------------------+
| Dedicated identity guard | Denies, for one identity only:         | Applies to that identity only.       |
|                          | touching the shared wildcard           |                                      |
|                          | certificate, deleting anything but     |                                      |
|                          | test namespaces.                       |                                      |
+--------------------------+----------------------------------------+--------------------------------------+
| Pod Security baseline    | Test namespaces refuse privileged,     | Closes the edit-role escape. Label   |
|                          | host-mounted and host-network pods.    | must exist before the role is bound. |
+--------------------------+----------------------------------------+--------------------------------------+
| Binder (every 30 s)      | Sets the Pod Security label first,     | Up to about 30 seconds before a new  |
|                          | then binds roles on new namespaces.    | namespace gets access. One           |
|                          |                                        | Deployment to keep alive.            |
+--------------------------+----------------------------------------+--------------------------------------+
| Namespace roles          | Edit in test, read-only in production, | Exec exposes environment variables,  |
|                          | exec as its own separate role.         | so grant it deliberately.            |
+--------------------------+----------------------------------------+--------------------------------------+
| Vault policy (#18)       | Warns on deleting or hand-editing the  | Helm upgrades, apply and pod         |
|                          | auto-unseal components and the Vault   | deletion are deliberately not        |
|                          | workloads.                             | flagged.                             |
+--------------------------+----------------------------------------+--------------------------------------+
```

## Where This Leaves Me

The pattern I’d keep is a warning that teaches, backed by a wall only where the identity makes a wall possible. Warn-only rails are easy to adopt because they never get in the way of an urgent fix.

But rails built on trust still depend on someone reading them. Seven weeks in, I can describe the design far better than I can measure whether it works.

Which objects in your cluster would you put a sign on first, and what would the sign say?

- GitHub: [jasonChen0604](https://github.com/jasonChen0604)
- Portfolio: [jason-chen-1cb56.web.app](https://jason-chen-1cb56.web.app/)
- LinkedIn: [jason-cj-chen](https://www.linkedin.com/in/jason-cj-chen/)
