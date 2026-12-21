# Push notifications: web push, FCM, APNs

> Read when: sending push from a server (web push with VAPID, Firebase Cloud Messaging, Apple Push Notification service), debugging pushes that are "sent" but never shown, cleaning tokens, or adding iOS web push. Client-side permission and token code lives in `../mobile/MODULE.md`. Verified: 2026-12-19.

## 1. Pick the path
| Target | Path | Note |
|---|---|---|
| Browsers (Chrome, Firefox, Edge, Safari macOS) | Web Push protocol + VAPID (`web-push` for Node, `pywebpush` for Python) | Payload encrypted per subscription; the push service only routes |
| iPhone/iPad web app | Same Web Push, iOS/iPadOS 16.4+ | Only for web apps added to the Home Screen; permission must come from a direct user action; no Apple Developer membership needed; allow `*.push.apple.com` if you filter egress |
| Android app | FCM HTTP v1 | OAuth2 service-account credentials; the old `key=` server key API is gone |
| iOS app | APNs direct (HTTP/2 + `.p8` token) or FCM forwarding to APNs | Direct gives full header control; FCM gives one API for both |
| Many tokens, same message | FCM `sendEach`/`sendEachForMulticast` (firebase-admin 14: up to 500 messages per `sendEach`) or topics for large fan-out | Device groups are deprecated and stop working after 2027-09-29: keep your own user-to-token mapping |

firebase-admin 14's `Messaging` exposes `send`, `sendEach`, `sendEachForMulticast`, topic subscribe/unsubscribe; `sendMulticast`, `sendAll` and `sendToDevice` are not in it. The `MulticastMessage` overload of `sendEachForMulticast` is deprecated in favour of one that takes Firebase Installation IDs (`FidMulticastMessage`): read the current FCM docs before writing new multicast code.

## 2. Web push
Server side:
```ts
import webpush from 'web-push';
webpush.setVapidDetails('mailto:ops@example.com', process.env.VAPID_PUBLIC!, process.env.VAPID_PRIVATE!);
// keys once: npx web-push generate-vapid-keys ; the public key also goes to the client (applicationServerKey)

export async function pushTo(sub: PushSubscriptionRow, msg: { title: string; url: string; tag: string }) {
  try {
    await webpush.sendNotification(sub.json, JSON.stringify(msg), { TTL: 3600, urgency: 'normal', topic: msg.tag });
  } catch (e) {
    const code = (e as { statusCode?: number }).statusCode;
    if (code === 404 || code === 410) await db.pushSub.delete({ where: { endpoint: sub.endpoint } });
    else if (code === 429) throw new RetryLater(e);       // honour Retry-After
    else throw e;
  }
}
```
Client side, the service worker must show a notification for every push it receives (browsers penalise silent pushes):
```js
self.addEventListener('push', (e) => {
  const m = e.data ? e.data.json() : { title: 'Update', url: '/' };
  e.waitUntil(self.registration.showNotification(m.title, { tag: m.tag, data: { url: m.url } }));
});
self.addEventListener('notificationclick', (e) => { e.notification.close(); e.waitUntil(clients.openWindow(e.notification.data.url)); });
```
- Store the whole subscription (`endpoint`, `keys.p256dh`, `keys.auth`) per user and device; unique on `endpoint`.
- Keep the VAPID key pair stable: rotating it invalidates every existing subscription.
- Ask for permission after a user action that explains the value (a "notify me" button), never on page load; a denied permission is very hard to get back.
- `topic` replaces a pending undelivered message with the same topic; `TTL: 0` means deliver now or drop.
- Payload limit is small (about 4 KB after encryption overhead): send an id and a URL, fetch the rest on click.
- `web-push` 4.0.0 (2026-11-06) ships as ESM (`"type": "module"`): `import webpush from 'web-push'`; a CommonJS `require` needs Node 20.19+/22.12+ (`require(esm)`), or stay on 3.6.x.

**Declarative Web Push (Safari: iOS/iPadOS 18.4+, macOS 15.5+).** A push whose JSON has the top-level magic key `"web_push": 8030` and a `notification` object (`title` and `navigate` required; `body`, `lang`, `dir`, `silent`, `app_badge` optional) is shown by the browser itself, with no service worker; `window.pushManager.subscribe(...)` works without one. If a service worker exists it still gets the `push` event and may change the notification, and the declarative content is the fallback if its JavaScript fails. Older browsers parse the same JSON in their `push` handler, so send this shape to every subscription and keep the handler for them. Because a visible notification always appears, there is no silent-push penalty. Arabic: set `lang` and `dir` in the payload.

## 3. FCM HTTP v1
- Endpoint `POST https://fcm.googleapis.com/v1/projects/<project>/messages:send` with an OAuth2 access token from a service account (firebase-admin does this).
- **Message kinds**: `notification` (system shows it when the app is in background) vs `data` (your code handles it; on iOS background delivery is not guaranteed). Mixed messages behave differently per platform and app state: test all three states (foreground, background, killed).
- **Android**: `android.priority: high` only for messages the user must see now; overuse gets deprioritised. `collapse_key` for replaceable updates; `ttl` for expiry.
- **iOS through FCM**: put APNs headers in `apns.headers` (`apns-push-type`, `apns-priority`, `apns-collapse-id`) and the payload in `apns.payload.aps`.

Token hygiene (from Firebase's token guidance):
| Fact | Do |
|---|---|
| FCM calls a registration stale if the app instance has not connected for a month (default) | store `token`, `user_id`, `platform`, `last_seen_at`; update on every app start |
| Android registrations inactive for 270 days expire and are garbage-collected | expect `UNREGISTERED` for those |
| iOS has no 270-day expiry (APNs decides) | delete stale iOS tokens yourself after your window |
| `UNREGISTERED` (404) = invalid/expired; `INVALID_ARGUMENT` (400) = invalid token **only if** the payload is valid | delete on `UNREGISTERED`; on `INVALID_ARGUMENT` check the payload before deleting |
| Monthly refresh of legacy tokens balances battery and freshness; more often than weekly gains nothing | app re-sends token on start; server job removes rows older than the window |

## 4. APNs direct
| Item | Value |
|---|---|
| Hosts | `api.sandbox.push.apple.com:443` (development builds), `api.push.apple.com:443` (TestFlight/App Store); port 2197 also works |
| Protocol | HTTP/2 with TLS 1.2+; one connection, many streams; reuse for hours or days; PING after an hour idle |
| Path | `POST /3/device/<hex device token>` |
| `apns-topic` | bundle id; suffixes per type (`.voip`, `.push-type.liveactivity`, `.push-type.widgets`, `.location-query` ...) |
| `apns-push-type` | must match the payload (`alert`, `background`, `voip`, `liveactivity` ...); required on watchOS, recommended elsewhere; missing or wrong = delay, error or drop |
| `apns-priority` | `10` now, `5` power-aware, `1` lowest; `background` pushes must use `5` (10 is an error) |
| `apns-expiration` | epoch seconds; `0` = try once, do not store; APNs stores at most one notification per bundle id while offline, up to 30 days |
| `apns-collapse-id` | at most 64 bytes; same id replaces the previous |
| Payload | uncompressed JSON, max 4096 bytes (VoIP 5120) |
| Auth | token-based JWT (ES256, `.p8` key, `kid` + team `iss`); works for all push types and all your apps; certificates expire yearly and cover fewer types |

- Wrong environment is the top "works in debug, silent in production" cause: a development token sent to the production host returns `BadDeviceToken`.
- APNs may reorder notifications and batches priority 5/1 deliveries; do not encode sequence in push order.
- Reuse the provider JWT for a while instead of minting one per request (APNs rejects tokens refreshed too often and expires old ones); rotate on a timer, e.g. every 30-50 minutes.
- Record `apns-id` per send for debugging; read the response reason (`Unregistered` with a timestamp -> delete the token).

## 5. Design rules that save support tickets
- Respect per-user channel preferences and quiet hours on the server; the device setting is not enough.
- Deduplicate across channels: if push was opened, skip the reminder email.
- Badge counts come from the server's unread count in each payload, not from increments on the device.
- Localise on the server (user locale stored with the token) or use localisation keys (`loc-key`/`title-loc-key`) so the device's language applies.
- Deep links in payloads are untrusted input on the client: validate and require auth before acting (`../mobile/MODULE.md`).
- Lock-screen privacy: no amounts, codes or health data in the visible text for sensitive apps.

## 6. Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| Sent (200) but not shown on Android | `notification` vs `data` message while app killed | Channel id exists / notifications disabled for channel | Battery optimisation / priority downgraded |
| iOS works in debug, not in TestFlight | Production host vs sandbox | Token from a release build | `apns-topic` = release bundle id |
| iOS background push never wakes app | `apns-push-type: background`, priority 5, `content-available: 1` | Background modes capability | Throttling (frequent background pushes are rate limited) |
| Web push 410 for many users | Users cleared site data / unsubscribed | VAPID keys rotated | Endpoint stored truncated |
| iOS web app never asks | Opened in Safari tab, not from Home Screen | Request not inside a click handler | iOS older than 16.4 |

## Sources
- https://firebase.google.com/docs/cloud-messaging/manage-tokens
- https://firebase.google.com/docs/cloud-messaging/migrate-off-device-groups.md.txt
- https://app.unpkg.com/firebase-admin@14.2.0/files/lib/messaging/messaging.d.ts
- https://developer.apple.com/documentation/usernotifications/sending-notification-requests-to-apns
- https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/
- Declarative Web Push: https://webkit.org/?p=16535
- web-push 4.0.0 package metadata (ESM): https://registry.npmjs.org/web-push
