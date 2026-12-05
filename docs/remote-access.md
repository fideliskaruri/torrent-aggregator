# Remote access and local-network trust

Current .NET implementation, release 0.4.7. Source owners: [AccessModule](../backend/src/Api/Access/AccessModule.cs), [AccessState](../backend/src/Api/Access/AccessState.cs), [AccessMiddleware](../backend/src/Api/Access/AccessMiddleware.cs), [AccessTokens](../backend/src/Api/Access/AccessTokens.cs).

## Listeners are different trust boundaries

| Environment | Owner HTTP | Dedicated tunnel |
|---|---|---|
| Published desktop defaults | `127.0.0.1:3940` | `127.0.0.1:3939` when enabled |
| Root source launcher | `127.0.0.1:3968` | Saved/configured separate tunnel port |
| Shipped Docker Compose | Internal 3000, host loopback 3000 | Internal 3940 by Compose override; not the desktop default |

The owner listener trusts anyone who can reach it. Binding it to a LAN address or adding a machine-level forward does not add authentication; everyone reaching that port has owner authority. Loopback is not automatically reachable from a phone. The phone needs a reachable listener/forward, same-network routing and firewall/browser connectivity. There is no universal home IP or LAN-forwarding port in the product.

Cloudflare must target the **dedicated tunnel listener**, not the owner listener. Headers such as Cf-Ray/Access JWT arriving on the owner listener are refused as misrouted. Do not publicly expose the owner port and assume an Access header alone makes it safe.

## Cloudflare setup

1. Configure a Cloudflare Tunnel and an Access application for the chosen public hostname.
2. Allow the intended people in the Access policy. Keep the tunnel's forwarded public Host unchanged; origin checks depend on it.
3. On the computer running TorrentFlow, open Settings → Remote access and enter team domain, Access audience and owner email allow-list. Enable sharing for other signed-in readers only if wanted.
4. Use the exact tunnel URL displayed by Settings as the tunnel service destination. Desktop default is loopback 3939; Docker's internal address is different.
5. Restart only if Settings reports listener changes requiring restart. Use Check setup to validate signing-key/configuration availability. Turning remote access off refuses new tunnel requests immediately even if the listener remains bound until restart.
6. Open the public HTTPS hostname and sign in through Cloudflare Access.

TorrentFlow validates RS256 signature, issuer, audience, timing and email using the configured team's signing keys. Owner emails get owner capability; other admitted emails become the internally named `requester` role only if allowed. Unknown/expired/bad tokens are not owner sessions. Token failures and misconfiguration are distinct; hostnames or forwarded headers do not choose the role.

## Current shared-reader behavior

Title Requests were removed in 0.4.6. Shared readers can browse/search/title-read and access the permitted library/own notifications; they cannot submit requests, acquire torrents, inspect/manage transfers/settings or launch local files. The historical role name and retired tables remain compatibility details. `canRequest` and `canReviewRequests` are false. [Retired Requests](requests.md).

The owner can preview a restricted interface, but this is rendering/session storage only, not a second authenticated account or a security test. Backend guards enforce the actual role.

Open and Show in folder launch on the computer running TorrentFlow. They are refused through the tunnel and in containers; remote access is not TorrentFlow media streaming. A title may link out to usable Jellyfin separately.

## Configuration and API

Remote preferences are stored in the SQLite `Setting` section `remoteAccess`, with explicit host configuration as a startup overlay. They are not the old `remote-access.json` contract. Listener fields are Enabled, TunnelPort and TunnelBindAddress; team/audience/owners/shared-reader policy are applied through AccessState. Equal owner/tunnel ports are refused.

- GET `/api/settings/remote-access`: saved/running listener settings, editable/via/restartRequired and current setup description.
- PUT same route: **local listener only**, versioned settings validation. JSON/type/size/domain/port checks apply; through the tunnel it is refused.
- GET `/api/settings/remote-access/check`: explicit signing-key/setup check, not proof that a phone can route to the PC.
- GET `/api/me`: actual role/via, identity and own unread notifications. `pendingRequests` remains null compatibility data.
- `/cdn-cgi/access/logout`: tunnel sign-out at Cloudflare; no TorrentFlow password store is introduced.

Non-safe browser methods must meet the same-origin/site policy on both listeners, in addition to endpoint guards. Non-owner tunnel access is an allow-list, not “all GETs allowed.” Startup overlays and saved listener differences are visible through Settings; do not silently change machine networking while merely updating documentation.

Cloudflare settings preservation was verified during the 0.4.7 update. A fresh live Access sign-in, physical-phone/LAN/browser matrix and router/firewall configuration were not re-tested for that release. [Operations](operations.md) records platform/default distinctions.
