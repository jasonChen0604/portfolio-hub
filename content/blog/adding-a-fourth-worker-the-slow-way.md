---
title: "Adding a Fourth Worker the Slow Way"
slug: "adding-a-fourth-worker-the-slow-way"
author: "Jason Chen"
publishedAt: "2026-11-27"
excerpt: "The hands-on part of adding a worker node took 31 minutes. The proving took two days, and my benchmark still missed a disk problem I’m chasing."
tags: ["Kubernetes", "K3s", "DevOps", "Site Reliability", "Self Hosting"]
sourceUrl: "https://jason-chen-0604.medium.com/adding-a-fourth-worker-the-slow-way-cffbe0a8dc05"
coverImageUrl: "https://miro.medium.com/v2/resize:fit:1400/1*s6T-jYJTVrUkVhPSa6rZsw.png"
series: { name: "k3s-day2", part: 9 }
---

*Running Production Solo — k3s Day 2 · #9 — The hands-on part of adding a worker node took 31 minutes. The proving took two days, and my benchmark still missed a disk problem I’m chasing.*

![](https://miro.medium.com/v2/resize:fit:1400/1*s6T-jYJTVrUkVhPSa6rZsw.png)

*One node, two clocks.*

> *Running Production Solo — k3s Day 2 · #9 ｜ Main series:* [*Running Production Solo — Series Overview*](https://jason-chen-0604.medium.com/running-production-solo-my-k3s-high-availability-journey-series-overview-185da0289ace) *｜ Day 2 overview:* [*Running Production Solo — k3s Day 2: Series Overview*](https://jason-chen-0604.medium.com/running-production-solo-k3s-day-2-series-overview-c5c07031baf2) *｜ Prev:* [*Replacing ingress-nginx: The Plan Said 25 Seconds*](https://jason-chen-0604.medium.com/replacing-ingress-nginx-the-plan-said-25-seconds-784566a58e15) *｜ Next: coming soon*

## TL;DR

I added a fourth node to my **k3s** cluster, the first one that only runs workloads. I kept pods off it with a **taint**, proved networking, storage, backup and restore one gate at a time, then let pods in slowly. The join was boring. The surprises came from the VM template, from my own plan, and from a disk that passed every test I gave it.

## A Rental Car With Someone Else’s Route Still Loaded

The new VM arrived like a rental car. The seat was set for someone else, the radio was on their station, and, I’d learn on day two, their route home was still in the GPS.

The reason I wanted it was arithmetic. Each of my three server nodes allows 150 pods, and in early November I counted about 295 running. If one node went down, the other two would have to hold roughly 300 with no room left. So I asked for a fourth machine that does one job: run pods. No etcd, no floating address, no ingress.

Adding a node is a short page in the docs. I took the slow way on purpose, because this cluster carries production and I’m the only one watching it.

## The Fix, in One Sentence

Join the node behind a taint that keeps application pods away, make it prove each thing it will be trusted with, and only then let pods in gradually, a few at a time, with a soft taint as the brake.

## Quick Start: Diff the New Node Against a Running One, Then Join It Behind a Taint

The most useful habit was comparing the new machine to a healthy sibling instead of to my checklist. I did this by hand, file by file. The script below is the condensed version, and it assumes passwordless sudo. Expect noise in the diff, because the point is to read it.

```
OLD=server-1; NEW=new-worker
facts() {
  ssh "$1" 'sudo bash -s' <<'EOF'
timedatectl show -p NTPSynchronized
systemctl is-enabled docker iscsid multipathd
grep -vE '^(#|$)' /etc/fstab /etc/multipath.conf /etc/sysctl.d/*.conf
cat /etc/systemd/timesyncd.conf.d/*.conf /etc/netplan/*.yaml
ip -br route
resolvectl dns
EOF
}
diff <(facts $OLD) <(facts $NEW)
```

Run it before the node joins and again after. The join itself goes behind a taint. I started with `cordon`, and Pitfall 2 explains why that was a mistake. This is the order I'd use now, and I haven't run it as one script:

```
NODE=new-worker
until kubectl get node $NODE >/dev/null 2>&1; do sleep 1; done
kubectl taint node $NODE dmp/validation=true:NoSchedule
until kubectl -n longhorn-system get nodes.longhorn.io $NODE >/dev/null 2>&1; do sleep 2; done
kubectl -n longhorn-system patch nodes.longhorn.io $NODE --type merge -p '{"spec":{"allowScheduling":false}}'
```

When the gates have passed, swap the hard taint for a soft one and let Longhorn place replicas:

```
kubectl taint node $NODE dmp/warmup=true:PreferNoSchedule
kubectl taint node $NODE dmp/validation=true:NoSchedule-
kubectl -n longhorn-system patch nodes.longhorn.io $NODE --type merge -p '{"spec":{"allowScheduling":true}}'
```

## How It Actually Went

On Nov 23 I did the OS work between 13:56 and 14:06, joined the node at 14:07, validated until 14:26, and released it with a soft taint at 14:27. Half an hour of typing, once the planning was done. The node joins through the floating address, with its IP pinned and the same seven kubelet arguments as my other nodes.

What follows is not those 31 minutes. It’s the four places where I had to stop and change something, which is where the two days went.

## Pitfall 1: The Template Remembered Things I Didn’t

My checklist came from past scars: the mount layout, Docker, the iSCSI service, the NFS client package, the multipath blacklist, inotify limits. The diff against server 1 caught the first group. The template gave the new VM a 400 GB volume for Docker’s data directory, a 104 GB data volume, and Docker enabled. I removed the Docker volume, built a 120 GB one for containerd, grew the data volume to about 384 GB, and stopped Docker.

I was careful with `/etc/fstab` because a leftover line in it sent a node into emergency mode on reboot during the Nov 7 incident. I deleted the Docker mount line and ran `findmnt --verify` before rebooting, and the reboot came back clean.

Then the things my checklist never mentioned showed up, one at a time. The next day I noticed the node had no internal NTP setting: `NTPSynchronized` was `no` and the clock was about half a second off. I copied the drop-in file from server 1 and it synced.

The worst one surfaced the evening I joined it. The node’s exporter kept logging a DNS warning, and the host’s resolver listed public DNS servers first. The template had configured the second network card, which has no cable, with a static address, a default route and public DNS. Nothing used that route until the day something plugged the cable in.

I set that card to DHCP like the other nodes’ second cards. I used `netplan generate`, then reloaded networkd and ran `networkctl reconfigure` for one interface, not `netplan apply` for all of them, and kept the original file outside `/etc/netplan/` so it wouldn't be loaded as config.

Two more leftovers I only noted: the new VM shares its SSH host key and iSCSI initiator name with the existing nodes. They were all cloned from the same template. The iSCSI side is harmless because Longhorn only connects locally, and the SSH one is a security item I’ve noted but haven’t scheduled.

## Pitfall 2: Three Assumptions My Plan Got Wrong

First, I expected the node to be NotReady for a while after registering, so I wrote a loop to cordon it within a second. It was Ready on arrival. The loop still caught it in time, and a check showed no ordinary pods had landed.

Second, I’d planned to validate storage while the node was cordoned. Longhorn refused to start its instance-manager there. My cluster has `disable-scheduling-on-cordoned-node` set to true, which I suspect is why, though I never flipped it to check. The pod that attaches volumes stayed stopped, with the message that the node was unschedulable. I could have flipped that global setting, but I didn't want to change a production storage system's behavior for one node.

My original plan had also rejected a custom taint, on the theory that it would block the DaemonSets. That worry was only half right. A `NoSchedule taint doesn't evict pods that are already running, and these were. My notes also say Longhorn assigns its instance-manager by node name, so the scheduler isn't involved. A taint applied before those pods existed would likely have blocked them. So I swapped`the cordon for the taint, turned off Longhorn scheduling on that node, and uncordoned. The node then held 13 pods, all DaemonSets and the instance-manager. Longhorn had also auto-created a default disk on the 56 GB system drive, so I made the node's disks match the other three before allowing anything near it.

Third, the old controller. In the last article I scaled ingress-nginx to zero and kept its objects. Its DaemonSet had an affinity that said `hostname NotIn` and listed my three nodes. A fourth node isn't on that list, so a pod started on it, on the host network, bound to ports 80 and 443. Nobody sent it traffic, but it could have written to Ingress status. It didn’t. I changed the affinity to a label no node carries, and the pod disappeared. It's the one place where keeping the old controller cost me something.

## Pitfall 3: Proving Storage Without Fooling Myself

The cheap gates came first. A volume with its engine on the new node and its replicas elsewhere mounted over iSCSI with no multipath device in the way, and a shared RWX volume mounted over NFS. DNS, cross-node pod traffic and the backup NAS all answered. For the NAS I mounted the export directly from the node and wrote and deleted a file, because an open port doesn’t mean the export allows a new IP.

The expensive gate was “can this node actually hold data?” After confirming no volume was degraded, I let Longhorn schedule on the node for about six minutes. I created a three-replica volume, and the replicas landed on three different nodes, including the new one. I wrote 50 MB, noted the checksum, deleted the other two replicas, waited until the engine showed one replica, dropped the page cache, and read the file back. The checksum matched, and Longhorn rebuilt the other two from the new node’s copy in about a minute.

The trap was timing. Right after deleting the other replicas, they still showed as read-write for roughly a minute, so a read during that window proved nothing. I only counted the read after the engine listed a single replica.

```
kubectl -n longhorn-system get engines.longhorn.io -l longhornvolume=<vol> -o jsonpath='{.items[0].status.replicaModeMap}'
echo 3 | sudo tee /proc/sys/vm/drop_caches
```

Backups had a similar problem. Longhorn won’t let you choose which replica it backs up from, so I lowered the volume to one replica and deleted the other two by hand, since reducing the count doesn’t remove the extras. The backup completed to the NAS. Then I did the part that makes a backup mean something: I wrote 60 MB and 20 MB of random data plus a text file, recorded their SHA-256 sums, backed up, restored into a new volume, mounted it read-only from a different node, and `sha256sum -c` passed.

## Pitfall 4: The Disk That Passed Its Exam

On Nov 23 at 14:00 I ran `fio` on the new node, shaped like etcd's write pattern: p99 of 23.7 ms for fdatasync, about the same as the etcd fsync p99 on my best server at that moment (a different measurement, but the same kind of delay). I wrote down that it was in the same class and moved on.

A day later, while I was moving test-environment pods onto the node, the disk’s write latency jumped to 130–300 ms and a storage alert fired. It dropped back to 3–4 ms when things went quiet. I blamed the 721 MB image pull and the burst of writes.

On Nov 25, about 43 hours after I let pods in, I removed the warm-up taint. My evidence was a quiet hour: CPU 3%, memory 7%, no write latency above 26.5 ms. Every check passed, and I’d been grading the disk on its idle behavior.

On Nov 27 I compared four days of per-minute data. When the disks were writing 5 to 15 MB/s, the new node’s median write latency was 164 ms against 17 ms on the best server. At 15 to 50 MB/s it was 235 ms against 24 to 42 ms on the older ones, and the containerd volume was the worst. The CPU steal, ballooning, controller and queue settings matched.

I suspected the first write to a never-touched thin disk block. So I wrote a 2 GB file twice with throttled direct I/O. The first pass averaged 37.5 ms and the overwrite 37.0 ms, so a first-write penalty doesn’t explain it. The only config difference I found was `vm.dirty`: I'd deliberately skipped the tuning file from my other nodes because its name said "etcd" and this node doesn't run etcd. I applied it at 15:33 on Nov 27. Direct I/O can't show its effect, so I won't know for a few days.

## What I Can’t Prove

I can’t tell you why this disk is slow under load. It might be the datastore, an IOPS cap, or the tuning I skipped. The infrastructure team confirmed where the VM is placed, but I still don’t know the disk type, the datastore or any IOPS cap, and until I do I’m keepingLonghorn replica rebalancing off for this node.

Other gaps:

- The gate-1 benchmark was one run on an idle disk. I’d call it a smoke test now, not a verdict.
- I haven’t tested what happens when the node holding an RWX share manager goes down, or how long a large-volume restore takes.
- I haven’t checked whether the nightly backup run used this node’s replicas.
- I only moved test-environment pods by hand. Production pods reach the node as they’re recreated, not through a move I planned and watched.

## Under the Hood

```
+--------------------------+----------------------------------------+--------------------------------------+
| Stage                    | What I did                             | What to remember                     |
+--------------------------+----------------------------------------+--------------------------------------+
| Diff vs a sibling        | Compared the new VM to a running       | Template residue: Docker volume,     |
|                          | server, file by file.                  | public DNS and a default route on an |
|                          |                                        | unplugged NIC, no NTP, shared host   |
|                          |                                        | keys.                                |
+--------------------------+----------------------------------------+--------------------------------------+
| Join                     | Agent join through the floating        | Node was Ready on arrival. etcd      |
|                          | address, IP pinned, same 7 kubelet     | stayed at 3 members.                 |
|                          | args.                                  |                                      |
+--------------------------+----------------------------------------+--------------------------------------+
| Isolation                | Taint dmp/validation NoSchedule plus   | Cordon stops Longhorn starting its   |
|                          | Longhorn scheduling off.               | instance-manager.                    |
+--------------------------+----------------------------------------+--------------------------------------+
| Old DaemonSet            | Changed the retired nginx affinity to  | A NotIn list of old nodes attracts   |
|                          | a label no node has.                   | every new one.                       |
+--------------------------+----------------------------------------+--------------------------------------+
| Storage gates            | RWO, RWX, 3-replica write, backup,     | Count a read only after the engine   |
|                          | restore with sha256.                   | lists one replica.                   |
+--------------------------+----------------------------------------+--------------------------------------+
| Warm-up                  | PreferNoSchedule taint, then test pods | Soft brake: new pods prefer other    |
|                          | moved in small batches.                | nodes, nothing is evicted.           |
+--------------------------+----------------------------------------+--------------------------------------+
| Taint removal            | Removed it after about 43 hours on     | CPU 3%, memory 7%, write latency     |
|                          | quiet-hour numbers.                    | under 27 ms, all at idle.            |
+--------------------------+----------------------------------------+--------------------------------------+
| Load comparison          | Compared 4 days of per-minute disk     | 164 ms median vs 17 ms under light   |
|                          | latency across nodes.                  | writes. Cause unknown.               |
+--------------------------+----------------------------------------+--------------------------------------+
```

## Where This Leaves Me

The worker is in the pool and has taken pods without trouble. Whenever I look at a quiet moment it looks perfect, which is exactly why I don’t trust those moments any more.

Next time I’ll add a load test to the validation gate, with sustained writes at real volume, and compare it against a server running at the same time. I’d also treat every file my other nodes have and the new one doesn’t as a question, not as noise.

When you added a node to a cluster that had been running for a while, what did it inherit from its template that no checklist mentioned?

- GitHub: [jasonChen0604](https://github.com/jasonChen0604)
- Portfolio: [jason-chen-1cb56.web.app](https://jason-chen-1cb56.web.app/)
- LinkedIn: [jason-cj-chen](https://www.linkedin.com/in/jason-cj-chen/)
