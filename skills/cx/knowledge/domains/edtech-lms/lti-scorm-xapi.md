# LTI 1.3, SCORM, cmi5 and xAPI in practice

> Read when: building an LTI 1.3 tool (or platform), adding grade passback, rosters or Deep Linking, playing or exporting SCORM packages, launching cmi5 AUs, or sending xAPI statements to an LRS.

## LTI 1.3 registration data (per platform, per tool)
| Field | Who provides | Notes |
|---|---|---|
| Platform issuer (`iss`) | platform | e.g. the LMS base URL; exact string match |
| Client id | platform | one per tool registration; the `aud` of launches |
| Deployment id(s) | platform | one registration can have many deployments (per course/site) |
| Platform OIDC auth URL, token URL, JWKS URL | platform | fetch keys by `kid`, cache with rotation |
| Tool login initiation URL, redirect URI(s), JWKS URL | tool | redirect URIs exact match |
Store registrations in a table keyed by (`iss`, `client_id`); look up by both on every launch. Multi-tenant tools: never let one platform's registration validate another's tokens.

**Dynamic Registration (1EdTech LTI-DR 1.0) instead of copy-pasting six URLs.** Canvas flow (Instructure docs): the admin pastes your registration URL; the platform iframes it with `openid_configuration` and `registration_token`; your tool GETs the platform's OpenID configuration with the token as bearer, POSTs its client registration to `registration_endpoint` (Canvas requires `application_type: web`, `response_types: [id_token]`, `token_endpoint_auth_method: private_key_jwt`; custom parameter values are strings), stores the returned `client_id`, then calls `window.parent.postMessage({ subject: 'org.imsglobal.lti.close' }, '*')`. Admins may cut requested scopes before approving: read the granted registration back and warn when AGS/NRPS scopes are missing. The registration URL is public: protect it (login or one-time code), because anyone can otherwise register your tool into their LMS.

## Launch flow
1. Platform calls the tool's login initiation URL with `iss`, `login_hint`, `target_link_uri`, optional `lti_message_hint`, `client_id`, `lti_deployment_id`.
2. Tool checks `iss` (+ `client_id`) is registered, creates `state` and `nonce`, stores them, redirects to the platform auth URL (`scope=openid`, `response_type=id_token`, `response_mode=form_post`, `prompt=none`, `redirect_uri`, `login_hint`, `lti_message_hint`, `state`, `nonce`).
3. Platform POSTs `id_token` + `state` to the redirect URI.
4. Tool verifies `state`, then the `id_token` (signature by `kid`, `iss`, `aud`/`azp`, `exp`, `iat`, `nonce` single use, `deployment_id`, `message_type`, `version`), then routes on `message_type`:
   - `LtiResourceLinkRequest`: open the resource for `https://purl.imsglobal.org/spec/lti/claim/resource_link` id in `context`.
   - `LtiDeepLinkingRequest`: show a content picker.
5. Create your own session bound to (platform, deployment, context, user, roles). LTI user ids (`sub`) are per platform: key users by (`iss`, `sub`).

**Cookies.** The tool runs in an LMS iframe; browsers block third-party cookies, so a `state` cookie set in step 2 is gone in step 4. Options: (a) LTI Client Side postMessages / platform storage: the tool stores `state`/`nonce` in a platform-provided frame via `postMessage` (Canvas, Blackboard Learn and others document support; check the platform's capabilities); (b) launch in a new window/tab; (c) carry `state` server-side keyed by a value that comes back in the POST. Do not "fix" it with `SameSite=None` alone: partitioned/blocked cookies still fail in some browsers.

## Claims you will read
| Claim (prefix `https://purl.imsglobal.org/spec/`) | Use |
|---|---|
| `lti/claim/message_type`, `lti/claim/version` (`1.3.0`) | routing, sanity |
| `lti/claim/deployment_id` | registration check |
| `lti/claim/roles` | URIs like `http://purl.imsglobal.org/vocab/lis/v2/membership#Instructor` / `#Learner` |
| `lti/claim/context` | course id/label/title |
| `lti/claim/resource_link` | which placed link was launched |
| `lti/claim/custom` | custom params configured on the link |
| `lti-ags/claim/endpoint` | `lineitems`, `lineitem`, granted `scope`s |
| `lti-nrps/claim/namesroleservice` | `context_memberships_url` |
| `lti-dl/claim/deep_linking_settings` | `deep_link_return_url`, accepted types, `data` to echo back |
Roles are per context. An Instructor in one course is a Learner elsewhere.

## Services (OAuth2 client credentials with a signed JWT assertion)
- Get a platform token: `POST token_url` with `grant_type=client_credentials`, `client_assertion_type=urn:ietf:params:oauth:client-assertion-type:jwt-bearer`, `client_assertion=<JWT signed with the tool key, iss=sub=client_id, aud=token_url, short exp, unique jti>`, `scope=<space-separated service scopes>`.
- AGS scopes: `https://purl.imsglobal.org/spec/lti-ags/scope/lineitem`, `.../scope/result.readonly`, `.../scope/score`. NRPS: `https://purl.imsglobal.org/spec/lti-nrps/scope/contextmembership.readonly`.
- Cache tokens until shortly before `expires_in`; one token per (platform, scope set).

**AGS (grades).**
- Line items: use the one in the launch claim (`lineitem`) when the instructor created the link with a grade column; otherwise create or find your own via `lineitems` (tag with `resourceId`/`tag` to find it again, never create duplicates on each launch).
- Score POST body: `userId`, `scoreGiven`, `scoreMaximum`, `activityProgress` (`Initialized|Started|InProgress|Submitted|Completed`), `gradingProgress` (`FullyGraded|Pending|PendingManual|Failed|NotReady`), `timestamp`, optional `comment`. Media type `application/vnd.ims.lis.v1.score+json`.
- `Pending`/`PendingManual` for essays awaiting a human; send `FullyGraded` when done.
- Platforms keep the latest timestamp; a retry with an older timestamp is ignored. Queue scores, retry with backoff, record per learner state (`queued`, `sent`, `failed`), and surface failures to instructors.

**NRPS (rosters).** `GET context_memberships_url` with `Accept: application/vnd.ims.lti-nrps.v2.membershipcontainer+json`; follow `Link: <...>; rel="next"` headers; use `rlid` for link-level membership. Fetch on demand or periodically; do not assume emails are present (privacy settings).

**Deep Linking.** Respond by auto-POSTing a JWT (`LtiDeepLinkingResponse`, signed by the tool, `aud` = platform issuer, `iss` = client id, echo `data`, include `deployment_id`) to `deep_link_return_url` with `content_items` (e.g. `ltiResourceLink` with `url`, `title`, `custom`, optional `lineItem { scoreMaximum, label, resourceId }`).

**Legacy LTI 1.1** (OAuth 1.0a signatures, `lis_outcome_service_url`): migrate to 1.3; many platforms provide migration claims mapping old user/context ids.

## SCORM runtime
| Topic | SCORM 1.2 | SCORM 2004 (3rd/4th edition) |
|---|---|---|
| API object | `window.API` | `window.API_1484_11` |
| Calls | `LMSInitialize`, `LMSGetValue`, `LMSSetValue`, `LMSCommit`, `LMSFinish`, `LMSGetLastError` | `Initialize`, `GetValue`, `SetValue`, `Commit`, `Terminate`, `GetLastError` |
| Status | `cmi.core.lesson_status` (`passed`, `completed`, `failed`, `incomplete`, `browsed`, `not attempted`) | `cmi.completion_status` + `cmi.success_status` |
| Score | `cmi.core.score.raw/min/max` | `cmi.score.raw/min/max/scaled` (−1..1) |
| Bookmark | `cmi.core.lesson_location` (SPM 255) | `cmi.location` (SPM 1,000) |
| State blob | `cmi.suspend_data` SPM 4,096 chars | `cmi.suspend_data` SPM 64,000 chars (2nd edition: only 4,000) |
| Session time | `cmi.core.session_time` `HHHH:MM:SS.SS` | `cmi.session_time` ISO 8601 duration (`PT1H5M10S`) |
| Exit | `cmi.core.exit` (`suspend`, `logout`, ``) | `cmi.exit` (`suspend`, `normal`, …) |
Player rules:
- The content finds the API by walking `window.parent`/`opener` chains: your player must expose it in a reachable frame before the SCO loads.
- All values are strings; validate against the data model and return the right error codes (`scorm-again` does this).
- Persist commits server-side with a sequence number per attempt; out-of-order commits must not regress status.
- Flush on `pagehide` and `visibilitychange` with `fetch(..., { keepalive: true })` or `navigator.sendBeacon`; synchronous XHR in unload handlers is blocked by modern browsers.
- Package import: validate `imsmanifest.xml`, resolve `resources`/`href`, reject absolute paths and `..`, cap sizes; serve content from an isolated origin.
- Authoring side: keep `suspend_data` compact (compress JSON with LZ-based compressors; store ids not texts).

## cmi5 (xAPI-based packaging)
- Course structure `cmi5.xml` defines AUs with launch URLs and `moveOn` (`Passed`, `Completed`, `CompletedAndPassed`, `CompletedOrPassed`, `NotApplicable`), `masteryScore`, `launchMethod`.
- Launch URL params: `endpoint` (LRS), `fetch` (one-time auth token URL), `registration`, `activityId`, `actor`. The AU POSTs to `fetch` once to obtain the auth token; a second fetch fails by design.
- AU must read the LMS launch data (State API document `LMS.LaunchData`), send `initialized` first, at most one of `passed`/`failed` and `completed` per session as applicable, and `terminated` last. The LMS sends `launched`, `satisfied`, `abandoned`, `waived`.
- cmi5 "defined" statements carry the cmi5 context category; extra "allowed" statements are fine but do not affect moveOn.

## xAPI 2.0 and the LRS
- Standard: IEEE 9274.1.1-2023 (xAPI 2.0); 1.0.3 is archived but many LRSs still speak it: send `X-Experience-API-Version` matching what the LRS supports (read `GET /about`).
- Statement: `actor` (prefer `account: { homePage, name }`), `verb` (IRI from a published profile), `object` (activity IRI you control), `result` (`score.scaled`, `success`, `completion`, `duration`), `context` (`registration`, `contextActivities` parent/grouping, platform, language), `timestamp` (with offset).
- Set statement `id` (UUID) on the client: re-sending the same id with the same content is idempotent; a different statement under an existing id is rejected (409).
- Batch: `POST /statements` with an array; offline queue on mobile; never block the UI on the LRS.
- Reading: `GET /statements` with `since`, `until`, `verb`, `activity`, `registration`, follow `more` links. LRS queries are not analytics: copy into your warehouse for reports.
- Voiding: send a statement with verb `http://adlnet.gov/expapi/verbs/voided` referencing the wrong one; never delete.
- Profiles: reuse published xAPI profiles/vocabularies (ADL, cmi5) before inventing verbs; consistency is what makes data comparable.

## Tests worth writing
| Test | Expectation |
|---|---|
| Launch with token signed by another platform's key | rejected |
| Same `nonce` twice | second rejected |
| Deep Linking response JWT decoded by the platform | content item placed with line item |
| AGS retry after timeout | one grade, newest timestamp wins |
| SCORM 1.2 package resumes after mobile tab kill | bookmark and `suspend_data` restored |
| 5,000-char `suspend_data` on a 1.2 player | handled (compressed or error surfaced), never silently truncated |
| cmi5 AU fetches token twice | second fetch fails, AU uses the first |
| Same xAPI statement id twice | stored once |
