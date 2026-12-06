# Belltower HTTP API (internal)

This is the API the web UI uses. It's documented to help with development, and it may change between versions. For
scripts and monitoring tools, use the stable [automation API](API-V1.md) (`/api/v1/`), which is versioned and won't
break within 1.x.

Types and request schemas live in [`shared/src`](../shared/src) (`@tt/shared`). This page lists the routes and
their behavior. Everything is JSON unless noted. Timestamps are UTC ISO strings; `dueDate` is `YYYY-MM-DD` and
`dueTime` is `HH:MM`, both in the app time zone (`AppConfig.timeZone`).

## Conventions

- **Session**: an HttpOnly cookie `tt_sid`. The browser sends it automatically; use `credentials: 'same-origin'`.
- **CSRF**: every non-GET request to `/api/*` **must** send the header `X-Requested-With: tower-tracker`
  (`CSRF_HEADER` / `CSRF_VALUE` in shared). Without it the request gets `403 csrf`.
- **Errors**: always `{ error: string, message: string, details?: unknown }` with a matching HTTP status.
  | Status | `error` codes |
  |---|---|
  | 400 | `validation` (zod issues in `details`), `anchor_not_found`, `target_required`, `invalid_target` (a column in the body no longer exists: refetch), `bad_request` |
  | 401 | `unauthenticated` (no or expired session → show the login page), `invalid_password` |
  | 403 | `csrf`, `invalid_setup_code`, `forbidden` (an admin-only route called by a member, or someone else's work-log entry) |
  | 404 | `not_found`, `setup_not_available` |
  | 409 | `version_conflict` (body also has `card: CardDetail`, the current server copy), `open_instance`, `duplicate_link`, `not_worklog`, `card_deleted` (card is in the Trash), `card_archived` (card is archived), `not_done` (archive needs the Done column), `role_column`, `duplicate_name`, `managed_by_env`, `setup_required`, `password_changed`, `username_taken`, `owner_protected`, `last_admin`, `cannot_disable_self`, `cannot_delete_self`, `use_account_password`, `user_changed` |
  | 413 | `too_large` |
  | 429 | `rate_limited` (body also has `retryAfterSec`), `busy` |
  | 500 | `internal` |
- **Bodyless requests** (DELETE, logout, undelete, archive, restore) may still send `Content-Type: application/json`;
  the server ignores the header when there is no body.
- **No auth needed** for: `GET /health`, `GET /api/auth/status`, `POST /api/auth/login`, `POST /api/auth/setup`,
  `GET /api/auth/oidc/start`, `GET /api/auth/oidc/callback`, and static files. Everything else returns `401 unauthenticated` without a valid session.
- **Roles** (1.5): every session belongs to a person, an `admin` or a `member`. Routes marked **Admin** below answer
  `403 forbidden` to members: managing people, changing the install's settings (general, submit page and request
  types, resolution reasons, notification channels), backups and restores. Everything else (all board work, card
  import, your own profile, password and API tokens, reading settings) is open to everyone signed in. That includes
  two board actions with install-wide effects, on purpose: choosing where blocked cards go
  (`PUT /api/board/blocked-column`) and deleting a column (`DELETE /api/columns/:id`, which also resets the submit
  page's target column if it was that one). What a request changes is recorded as done by that person
  (`ActivityEntry.userId`, with `userName` for showing it). A work-log entry can only be edited or retracted by the
  person who wrote it or an admin.

## Auth

| Method & path | Body | Success | Notes |
|---|---|---|---|
| `GET /api/auth/status` | — | `AuthStatus` | Call on app load to choose between the setup page, the login page, or the app. `sso` is `{label}` when [single sign-on](#single-sign-on-15) is on and complete (the login page shows “Sign in with &lt;label&gt;”), otherwise `null`. `passwordLogin` is how the login page offers the password form: `shown`, `hidden` (behind a link) or `off` (only the owner, at `/login?password`); always `shown` while single sign-on is off or incomplete. |
| `POST /api/auth/setup` | `SetupBody {setupCode, username?, displayName?, password}` | `204` + cookie | First run only: creates the owner account (an admin; `username` defaults to `admin`: 2–32 of `a-z 0-9 . _ -`, never `tower-tracker`). The setup code is printed in the container log. `404 setup_not_available` once an account exists. `403 invalid_setup_code`. Password must be at least 12 characters. Logs you in as a remembered device. |
| `POST /api/auth/login` | `LoginBody {username?, password, remember}` | `204` + cookie | Usernames ignore case. No `username` (or an empty one), and `tower-tracker` (the name password managers saved before 1.5), mean the owner. `401 invalid_password` for a wrong password and equally for an unknown, deactivated or password-less account (same timing too), `429 rate_limited {retryAfterSec}`, `409 setup_required`. `403 password_login_off` when an admin turned password sign-in off while single sign-on is on, for anyone but the owner, and only after the password checked out (a wrong one still gets the `401`). `remember: true` gives a 90-day sliding cookie; otherwise the cookie lasts for the browser session with a 12-hour idle timeout. |
| `POST /api/auth/logout` | — | `204` | Clears the cookie. |
| `POST /api/auth/password` | `ChangePasswordBody {currentPassword, newPassword}` | `204` | Your own password. `401 invalid_password`, `409 managed_by_env` (the owner while `APP_PASSWORD` is set). Signs you out on your other devices; nobody else. |

## People (1.5)

| Method & path | Body | Success | Notes |
|---|---|---|---|
| `GET /api/me` | — | `MeResponse` | You: `UserInfo` plus `passwordManagedByEnv` (true only for the owner while `APP_PASSWORD` is set). |
| `PATCH /api/me` | `UpdateMeBody {displayName?, email?}` | `MeResponse` | Your profile. `email: null` removes it. |
| `GET /api/users` | — | `UserInfo[]` | The directory, for pickers and names in history: `{id, username, displayName, role, disabled, deleted, isOwner, email, hasPassword, createdAt, disabledAt, tagScope}`, active people first, then deactivated, then deleted. A deleted person (`deleted: true`, always also `disabled`) is kept only so done cards and history can name them: just the display name and username are left (the username stays taken). `tagScope`: the label ids a tag-restricted member sees (`[]` = sees nothing), null when not restricted; like `email`, only filled in for admins and on your own entry. `email` is null except for admins and your own entry. |
| `POST /api/users` | `CreateUserBody {username, displayName, role?, email?, password}` | `201 UserInfo` | **Admin.** `role` is `admin` or `member` (default). `password` is a temporary one to hand over (12+ characters). `409 username_taken`. |
| `PATCH /api/users/:id` | `UpdateUserBody {displayName?, email?, role?, disabled?, password?, tagScope?}` | `UserInfo` + `unassigned` | **Admin.** `tagScope: number[]` restricts a member to tickets with at least one of these labels (untagged tickets are hidden; `[]` means nothing); `null` lifts it. Making someone an admin lifts it. Setting or narrowing it unassigns them from every card they can no longer see (each logged); `unassigned` says how many. `409 cannot_restrict_admin`, `400 invalid_label`. `disabled: true` deactivates (signs them out everywhere, their API tokens stop working until re-enabled). `password` resets someone else's and signs them out; your own needs your current one, so it's `409 use_account_password` here (use `POST /api/auth/password`). `409 owner_protected` (the owner stays an active admin, and only the owner changes the owner's password), `409 last_admin` (one active admin must remain), `409 cannot_disable_self`, `409 managed_by_env`, `409 user_changed` (the id means someone else by now, e.g. after a restore: reload). A deleted person is `404`. |
| `DELETE /api/users/:id` | — | `DeleteUserResponse {unassigned}` | **Admin.** Deletes someone for good. History points at people, so their row stays with only the display name and username: email, password, single sign-on link, Discord and ntfy settings and tag restriction are wiped, and they're deactivated and marked `deleted`. The username stays taken (`409 username_taken` for a new person), so restores keep them deleted and old @mentions never point at someone new. Their sessions, watches and notifications are removed and their API tokens revoked. Their open cards (not done, archived or in the Trash) are unassigned, each logged as `assigned`; `unassigned` says how many. Done cards keep them. History entries and revisions by them carry `userDeleted: true`. `409 owner_protected`, `409 cannot_delete_self`, `409 last_admin`, `404` if they're gone already. |

### Tag-restricted accounts

A restricted member's requests (session or API token) only see tickets carrying one of their labels: lists, search,
calendar, history and notifications leave the others out, and any route naming a hidden ticket (or its checklist,
attachment, history entry or link) answers `404` as if it didn't exist. Other cards a visible ticket names in its
history show as "Hidden ticket". Board-wide changes answer `403 restricted`: labels (create, rename, delete,
reorder), columns (create, rename, delete, reorder, blocked column), `POST /api/cards/archive-done`, sort by priority
and recurring templates (create, change, delete, run). A ticket they create gets their labels when it has none of
them (`403 restricted` if none of their labels exist); creating labels by name (card import, `/api/v1` intake)
answers `403 restricted`. Giving a ticket to someone who can't see it is `400 assignee_cant_see`.

## Single sign-on (1.5)

Optional OIDC sign-in with Authentik, Authelia or another provider; see [SSO.md](SSO.md). While it's on, password sign-in is hidden behind a link by default, and an admin can show it or turn it off; the owner can always use a password.
`MeResponse.ssoLinked` says whether you're linked. Settings live in the private `oidc_settings` key, which backups
never contain.

| Method & path | Body | Success | Notes |
|---|---|---|---|
| `GET /api/auth/oidc/start` | — | `302` | **No session.** A page load (the login page's link), not a fetch. Redirects to the provider (authorization code, PKCE S256, `state`, `nonce`, `response_mode=query`) and sets an HttpOnly, SameSite=Lax `tt_oidc` cookie (path `/api/auth/oidc`, 10 minutes) holding the flow, sealed with AES-256-GCM under a key made at startup; the server keeps nothing per sign-in. On a host other than the app's address (Settings → General) it first redirects to `<appUrl>/api/auth/oidc/start?hop=1`. Not set up → `/login?sso_error=not_configured`; provider unreachable → `/login?sso_error=idp`. |
| `GET /api/auth/oidc/callback` | — | `302` | **No session.** Where the provider sends people back (the redirect URI `<appUrl>/api/auth/oidc/callback`). Needs a `tt_oidc` cookie this process sealed in the last 10 minutes and its `state` (compared in constant time); the provider's one-time code stops a replay. Exchanges the code with that redirect URI, checks the ID token's signature against the provider's keys (HS256 refused) and its claims (30 s clock tolerance), merges the userinfo claims, checks the required group, then signs in the linked account, else the one active non-admin account with the same verified email (if turned on), else a new member (if turned on). Success: a remembered session and `302 /`. Failure, including an unexpected error after the code exchange: `302 /login?sso_error=<code>`, codes in `SSO_ERROR_CODES`: `not_configured`, `state`, `denied`, `idp`, `clock`, `group`, `no_account`, `link_required`, `disabled`. A link flow goes back to `/account?sso=linked`, or `/account?sso_error=<code>` (also `link_session`, `taken`). |
| `POST /api/auth/oidc/link` | — | `{url}` | Starts linking the signed-in person (session and CSRF header needed); the page then goes to `url`. `409 sso_off`, `409 wrong_host` (not at the app's address, where the provider sends you back), `409 already_linked`, `502 sso_unreachable` (with a message for people). |
| `DELETE /api/auth/oidc/link` | — | `204` | Unlinks you. `409 needs_password` for an account without a password, and `409 password_login_off` for anyone but the owner while password sign-in is off (either would have no way in). |
| `GET /api/settings/oidc` | — | `OidcSettingsInfo` | **Admin.** Never returns the client secret: `secretSet` and `secretFromEnv` (`OIDC_CLIENT_SECRET` / `_FILE`, which wins over a saved one). `redirectUri` is null until the app's address is set; `ready` means on and complete. |
| `PUT /api/settings/oidc` | `OidcSettingsBody {enabled, preset, buttonLabel?, issuer, clientId, clientSecret?, scopes?, usernameClaim?, groupsClaim?, requiredGroup?, autoCreate?, linkByEmail?, allowHttpIssuer?, passwordLogin?}` | `OidcSettingsInfo` | **Admin.** `passwordLogin` is `shown`, `hidden` (the default) or `off`; left out, the saved choice stays. `400 would_lock_you_out` for `off` from an admin other than the owner whose own account isn't linked. `preset` is `authentik`, `authelia` or `custom`; the issuer's trailing slash is normalized for the first two. `clientSecret`: `null` keeps the saved one, `''` removes it; a new issuer on another host forgets it unless one is sent. Clears the discovery cache. `400 insecure_issuer` (`http://` without `allowHttpIssuer`), `400 sso_incomplete` (on without issuer, client ID or secret), `400 app_url_required`. |
| `POST /api/settings/oidc/test` | `OidcTestBody {preset, issuer, allowHttpIssuer?}` | `OidcTestResult {ok, message, issuer}` | **Admin.** Discovery against the form's issuer (saved or not, never cached), retrying once with the trailing slash flipped. `ok: false` with a message saying what went wrong. |

## Personal notifications (1.5)

Your bell, the cards you watch, and your own channels (Account → Notifications); see
[NOTIFICATIONS.md](NOTIFICATIONS.md#personal-notifications). Every route here is about the signed-in person, members
included; nobody reads or changes anyone else's. `CardDetail.watching` says whether you watch a card.

| Method & path | Body | Success | Notes |
|---|---|---|---|
| `GET /api/notifications?limit=30&after=<id>` | — | `NotificationsResponse {items, unread, latestId, teams}` | Your newest first, at most `limit` (1–100, default 30); `after` returns only ids above it. Each `NotificationItem` is `{id, type, cardId, ticketNo, cardTitle, actorName, text, createdAt, readAt}`: `type` is `assigned`, `mentioned`, `watching`, `new_unassigned` or `submitted`, and `text` is one sentence starting with who did it ("Alex Chen mentioned you: “…”"; for the last two, where the ticket came from: "New ticket from submit page (Sam)"). `unread` counts all of them, `latestId` is the newest id (0 for none). Notifications about a note that's been retracted are left out (they come back if it's restored), and so are ones you turned off in the app but kept for Discord or ntfy. With Teams off only `submitted` ones are listed and counted. `teams` says whether Teams is on; a tab that sees it change starts its "what's new" count over and reloads `/api/config`. The bell polls this every 30 seconds, so it's a *passive* route (`{config: {passive: true}}`): it checks your session without sliding its expiry, and a tab left open doesn't keep an idle session alive past its 12-hour timeout. |
| `POST /api/notifications/read` | `MarkNotificationsReadBody {ids?: number[], cardId?: number, all?: true}` | `{unread}` | Marks these, the ones about `cardId` (the app sends it when you open a card), or all of yours read; other people's are untouched. With Teams off only `submitted` ones are marked, so the rest are still unread when it's back on. `400 validation` with none of them. |
| `PUT /api/cards/:id/watch` | — | `{watching: true}` | Watch a card (any state, Trash included). Doing it twice is fine. `404` for an unknown card. |
| `DELETE /api/cards/:id/watch` | — | `{watching: false}` | Stop watching. |
| `GET /api/me/notifications` | — | `PersonalNotifySettings {discordUserId, ntfyTopic, prefs, install}` | `prefs` is `NotifyPrefs`: for each type, `{inApp, discord, ntfy}` booleans, with the defaults filled in (in the app for `assigned`, `mentioned` and `watching`, and for admins `submitted`; nothing else). Prefs saved before a type existed take its default; `submitted`'s follows the person's current role until they save their own. `install: {discord, ntfy}` says whether the install has the channel those ride on. |
| `PUT /api/me/notifications` | `PersonalNotifyBody {discordUserId, ntfyTopic, prefs}` | `PersonalNotifySettings` | `discordUserId`: 17–20 digits or `null`; `ntfyTopic`: `belltower-` and 1–54 of `A-Z a-z 0-9 - _`, or `null`, and not the install's own ntfy topic (`400 validation`); `prefs` complete, except that `submitted` may be left out (a tab on an older bundle), which keeps the saved choice. Stored in `users.discord_user_id`, `ntfy_topic` and `notify_prefs`. |
| `POST /api/me/notifications/test` | — | `PersonalTestResult {discord, ntfy}` | One test message on each channel you've filled in (`null` for the others): `{ok, message}`, where a channel the install hasn't set up is `ok: false` with a message saying so. `400 nothing_to_test` with neither filled in, `429 rate_limited {retryAfterSec}` after 5 in 10 minutes (it posts in a shared Discord channel), `503 unavailable` without a notifier. |

Who is told (rows are written in the change's transaction, so a rolled-back change tells nobody): the new assignee
(`assigned`); people @mentioned in a new note, or newly in an edited one, unless the note is retracted (`mentioned`);
people watching the card when it gets a note, moves (done, reopened and a park in the blocked column included) or
changes assignee (`watching`); for a ticket from the submit page, everyone with `submitted` on (admins by default), on
the channels of `submitted` and `new_unassigned` together; and, for a ticket from the submit page or an API token with
nobody assigned, everyone who turned `new_unassigned` on and wasn't just told `submitted` about it. Never the person
acting (an API token's owner *is* told), never deactivated people, at most one type per person and change (someone told
they were mentioned or assigned isn't also told as a watcher; someone who turned that type off still is), and once:
`(user_id, activity_id, type)` is unique. Notes that come with imported cards (card import, a new ticket through
`/api/v1`) notify nobody and don't make the importer watch; automation's later "Seen again" and "Recovered" notes do
notify watchers. You start watching a card when you create it in the app (`POST /api/cards`, `POST /api/tickets`), are
assigned it, are mentioned on it, or write a note on it. After the rows are written the server emits the internal event
`people_notified {ids, actor}`; the Notifier sends personal Discord and ntfy messages from it a few seconds later,
combined per person. `WEBHOOK_EVENTS` and the webhook payload are unchanged. Read notifications are pruned after 30
days, any after 90; they aren't in backups.

**With Teams off** (`teams_settings.enabled` false, the default) only `submitted` is written, to every active admin,
in the app only, whatever their prefs; no `people_notified` event is emitted, and the Notifier sends nothing personal
(it also drops what was waiting when Teams went off). A note's `@name` mentions nobody and makes nobody watch; the
writer still starts watching, and watching, assigning and the routes above keep working. A database without
`teams_settings` (a new install, an upgrade) gets it once at startup: on when more than one person is active, off
otherwise. Restoring a backup without it keeps the live install's setting.

## Config

| `GET /api/config` | → `AppConfig {appVersion, timeZone, maxUploadBytes, passwordManagedByEnv, teams, submitPageEnabled, bellTokens}` (`passwordManagedByEnv` is for the signed-in person: only the owner's password comes from `APP_PASSWORD`; `teams` is Settings → General → Teams, `submitPageEnabled` whether the submit page is on and `bellTokens` whether an unrevoked token rings the bell, so the app shell knows what to show without loading the settings) |
|---|---|

## Board

| Method & path | Body | Success |
|---|---|---|
| `GET /api/board` | — | `BoardResponse {columns, labels, cards}` (cards ordered by column, then position; archived and deleted cards excluded) |

## Columns

| Method & path | Body | Success | Notes |
|---|---|---|---|
| `POST /api/columns` | `ColumnNameBody {name}` | `Column` | Appended at the end (right). |
| `PATCH /api/columns/:id` | `ColumnNameBody {name}` | `Column` | Rename. |
| `PUT /api/board/blocked-column` | `{columnId: number \| null}` | `204` | The column newly blocked cards are moved to (`BoardResponse.blockedColumnId`); `null` turns it off. Triage and Done are refused (`400 invalid_target`). Defaults to the first column named like "Blocked"/"Waiting". |
| `PUT /api/columns/order` | `ReorderBody {ids}` | `Column[]` | `ids` must contain every column id exactly once, in the new left-to-right order. |
| `DELETE /api/columns/:id?targetColumnId=N` | — | `204` | `409 role_column` for the Triage/Done columns. If the column has any cards (including archived or deleted ones), `targetColumnId` is required (`400 target_required`). All its cards move to the bottom of the target, and each move is logged. |

## Labels

| Method & path | Body | Success | Notes |
|---|---|---|---|
| `POST /api/labels` | `LabelBody {name, color}` | `Label` | `409 duplicate_name` (case-insensitive). `color` is lowercase `#rrggbb`; offer `LABEL_COLORS`. |
| `PATCH /api/labels/:id` | `UpdateLabelBody` | `Label` | |
| `DELETE /api/labels/:id` | — | `204` | Removed from every card (including ones in the Trash); each affected card logs `labels_changed` with `reason: 'label_deleted'`. |
| `PUT /api/labels/order` | `ReorderBody {ids}` | `Label[]` | Every label id exactly once. |

## Cards

| Method & path | Body | Success | Notes |
|---|---|---|---|
| `POST /api/cards` | `CreateCardBody` | `201 CardDetail` | Defaults to the Triage column and `position: 'bottom'`. Logs `created`. |
| `GET /api/cards/:id` | — | `CardDetail` | Also works for archived and deleted cards (check `archivedAt` / `deletedAt`). |
| `PATCH /api/cards/:id` | `UpdateCardBody {expectedVersion, …fields}` | `CardDetail` | Send only the fields that changed. `409 version_conflict` (body includes the current `card`) if the card changed elsewhere; `409 card_deleted` if it is in the Trash. Each changed field logs one event. |
| `POST /api/cards/:id/complete` | `{includeChildren?: boolean = false, resolution?: {reason, note?}}` | `{card, orders, completed}` | Mark done: moves the card (and, with `includeChildren` on a work card, every open ticket filed under it) to the top of Done, and records `resolution` on every card moved. All or nothing: `409 blocked` with `stuck: [{id, ticketNo, title, blockers}]` if any of them is blocked by an open card outside the set. `completed` lists the ids moved. |
| `POST /api/cards/:id/move` | `MoveCardBody {toColumnId, afterCardId}` | `MoveCardResponse {card, orders}` | `afterCardId: null` puts the card at the top. To put it at the bottom, pass the id of the column's last visible card (if that is the card itself, nothing moves). Anchoring on a card id keeps the move correct while the board is filtered. `400 anchor_not_found` means the client is stale: refetch the board. Moving to another column logs `moved`. Entering the Done column sets `completedAt`; leaving it clears it. A card with open blockers (cards that block it and aren't done or in the Trash; `CardTile.blockedBy` counts them) can't enter Done: `409 blocked` with `blockers: [{id, title}]`. Reordering within a column logs nothing. `orders` holds the authoritative order for the affected column(s); apply it to the cache. |
| `POST /api/cards/move-many` | `MoveCardsBody {cardIds, toColumnId, afterCardId}` | `MoveCardsResponse {cards, orders}` | Moves several cards as one block (a folder's tickets): in the order listed, the first directly after `afterCardId` (`null` = top). One transaction, so if any card can't move, none do. `409 card_deleted` and `409 card_archived` name the card in `message`; `409 blocked` with `blockers: [{id, title}]` if a card entering Done has open blockers, even when the blocker is also in the list; `404 not_found`, `400 anchor_not_found` and `400 invalid_target` as for a single move. `400 validation` for a repeated id, or an anchor that is one of the cards. A card that changes column logs `moved`. `orders` holds the final order of every column involved. Web app only: not part of `/api/v1`. |
| `DELETE /api/cards/:id` | — | `204` | Soft delete (moves the card to Trash). Logs `deleted`. |
| `POST /api/cards/:id/undelete` | — | `CardDetail` | Restores the card from Trash to the bottom of its column. |
| `POST /api/cards/:id/archive` | — | `CardDetail` | Only allowed for cards in the Done column (`409 not_done`). |
| `POST /api/cards/:id/restore` | — | `CardDetail` | Un-archives the card to the bottom of its column. |
| `GET /api/cards/:id/activity` | — | `ActivityEntry[]` | Newest first. Who did it: `userId` (for an API token, its owner) and `tokenId`, both null for entries from before 1.5, the submit page, scheduled recurring runs and startup steps ("Create now" on a template runs as the person). `userName` (the person's display name), `userUsername` and `tokenName` are filled in alongside them (null when there's no person or token), so everyone can show who did what without listing people or tokens; display names aren't unique, usernames are. A `created` entry's `data.via` says how a card came in (`submit page (Sam)`, `card import`, `API token “Kuma”`, `Add ticket`). |
| `GET /api/cards/:id/status-link` | — | `StatusLinkInfo {path, active}` | The ticket's status page path (`/submit/status/<id>/<sig>`). `active` is false while the submit page is off. `409 not_ticket` for work cards, `409 deleted` in the Trash. Creates the signing secret the first time. |

## Card parts (Phase 2)

Every route below that changes a card returns the updated `CardDetail`, which now also carries
`checklists`, `attachments` and `links`.

| Method & path | Body | Success | Notes |
|---|---|---|---|
| `GET /api/cards?status=&q=&limit=` | — | `CardSummary[]` | `status`: `live` (default), `board`, `archived` or `trashed`. `q` matches titles, or `#id`. Used by the link picker, Archive and Trash. |
| `POST /api/cards/archive-done` | — | `{archived}` | Archives every card in the Done column. |
| `POST /api/cards/:id/checklists` | `ChecklistBody {title}` | `CardDetail` | Logs `checklist_added`. |
| `PUT /api/cards/:id/checklists/order` | `ReorderBody` | `CardDetail` | |
| `PATCH /api/checklists/:id` | `ChecklistBody` | `CardDetail` | Rename. |
| `DELETE /api/checklists/:id` | — | `CardDetail` | Logs `checklist_removed`. |
| `POST /api/checklists/:id/items` | `ChecklistItemBody {text}` | `CardDetail` | |
| `PUT /api/checklists/:id/items/order` | `ReorderBody` | `CardDetail` | |
| `PATCH /api/checklist-items/:id` | `UpdateChecklistItemBody {text?, checked?, state?}` | `CardDetail` | `state`: `open`, `done`, `failed` or `unverified`. `checked: true`/`false` (older clients) means `done`/`open`; when both are sent, `state` wins. A new mark logs one event: `checklist_item_checked` (now done), `checklist_item_unchecked` (now open) or `checklist_item_marked` with `state` (now failed or unverified). Sending the current mark again, or editing the text, logs nothing. |
| `DELETE /api/checklist-items/:id` | — | `CardDetail` | |
| `POST /api/cards/:id/links` | `CreateLinkBody {otherCardId, direction}` | `CardDetail` | `direction` from this card's view: `relates`, `blocks` or `blocked_by`. `409 duplicate_link`. Logged on both cards. |
| `DELETE /api/cards/:id/links/:linkId` | — | `CardDetail` | Logged on both cards. |
| `POST /api/cards/:id/worklog` | `WorklogBody {bodyMd, occurredAt?}` | `201 ActivityEntry` | `occurredAt` backdates the entry; it can't be in the future. |
| `PATCH /api/activity/:id` | `UpdateWorklogBody {bodyMd?, occurredAt?, retracted?}` | `ActivityEntry` | Work-log entries only (`409 not_worklog`). The previous text and time are kept as a revision. Only the entry's author (`userId`) or an admin may change it; entries without an author (from before 1.5) are admin-only. Anyone else gets `403 forbidden`. Retracting or restoring also adds a `worklog_retracted` / `worklog_restored` event (`data: {entryId, text}`) recording who did it, since the entry stays its author's. |
| `GET /api/activity/:id/revisions` | — | `ActivityRevision[]` | Oldest first; the first one is the original text. Each has `userId`, `userName` and `userUsername`: who replaced that version (null before 1.5). |
| `POST /api/cards/:id/attachments` | multipart, one or more `file` fields | `CardDetail` | Up to `MAX_UPLOAD_MB` per file and 10 files per request (`413 too_large`). The kind is detected from the content. |
| `GET /api/attachments/:id` | — | file | Images and text files are served inline, everything else as a download; `?download=1` always downloads. Sent with a sandboxing CSP. |
| `GET /api/attachments/:id/text?mode=head\|tail\|full` | — | `TextPreview` | Text files only (`415 not_text`). Previews 256 KB; `full` is limited to 5 MB. |
| `DELETE /api/attachments/:id` | — | `CardDetail` | Deletes the file; the history keeps its name. |

Work cards: `CreateCardBody` and `UpdateCardBody` accept `kind` (`'ticket'` default, or `'work'`) and `parentId`
(the work card a ticket is filed under; `null` takes it out). Only a work card can be a parent and only a ticket can
have one (`400 invalid_parent`); a work card that still has tickets can't become a ticket. Tiles carry `kind`,
`parentId` (null while the parent is archived or in the Trash), `childCount` and `childOpen`; `CardDetail` adds
`parent` and `children`. Filing logs `parent_changed` on the ticket and `child_added`/`child_removed` on the work
cards. `GET /api/cards?kind=work` lists only work cards.

**Assignees (1.5).** One person per card: `CardTile.assigneeId` (a user id, or null). Set it with `assigneeId` on
`POST /api/cards`, `POST /api/tickets` or `PATCH /api/cards/:id` (`null` unassigns). Assigning a deactivated person
is `400 assignee_disabled` and an id that isn't a person is `400 invalid_assignee`; someone deactivated while they
have a card keeps it until it's changed; deleting someone unassigns their open cards (done cards keep them). Each change logs `assigned` `{from, to, fromName, toName}`: user ids, and
the names as they were then. When `to` equals the entry's `userId`, that person took the card themselves. The server
also emits the internal event `card_assigned {cardId, from, to, actor}`; the install's notification channels ignore
it (personal notifications go out as `people_notified`, see [Personal notifications](#personal-notifications-15)).
"Take it" is `PATCH {assigneeId: <your id>, expectedVersion}`, so when two people take the same card the second gets
`409 version_conflict` with the winner's copy. The Mine and Unassigned pages are worked out in the browser from
`GET /api/board`. `/api/v1` and card import don't take an assignee.

`PATCH /api/cards/:id` also accepts `completedAt` (an ISO instant) to backdate when a card in Done was completed
(`409 not_done` otherwise; it can't be in the future).

**Resolutions (0.10).** A done card can say how it was resolved: `CardTile.resolution` (a reason such as "Fixed",
or null) and `CardDetail.resolutionNote` (Markdown, `''` when none). Set them with Mark done
(`POST /api/cards/:id/complete` with `resolution`) or later with `PATCH /api/cards/:id`
`{resolution: {reason, note} | null}` (`409 not_done` unless the card is done). Leaving Done clears them. Each
change logs `resolved` `{reason, note, from}`. The reasons offered are in `BoardResponse.resolutionReasons` and
`SettingsResponse.resolutionReasons` (first = default); any reason up to 40 characters is accepted, so renaming one
in Settings doesn't touch history. The note is included in search.

**Checklist marks (1.4).** Each `ChecklistItem` has a `state`: `open`, `done` (✓), `failed` (✗: failed, or "no" to
a yes/no item) or `unverified` (~: couldn't be verified, or still in progress). `checked` stays for older clients and
is true only for `done`; `checkedAt` is when the current mark was set (null while open). Tiles count
`checklistDone` (answered items: done plus failed), `checklistFailed`, `checklistUnverified` and `checklistTotal`.

## Phase 3: search, calendar, recurring maintenance

| Method & path | Body | Success | Notes |
|---|---|---|---|
| `GET /api/search?q=&labelIds=&columnIds=&priorities=&severities=&status=&from=&to=&limit=` | — | `SearchResult[]` | Full-text search over titles, descriptions, checklists, work logs and history. Every word must match somewhere on the card (prefix match). Archived cards are included (`status=board` or `archived` narrows it); the Trash never is. Lists are comma-separated; `none` matches cards with no priority/severity. `from`/`to` (local dates) keep cards with any activity in that range. Snippets mark hits with `…`, as plain text. |
| `GET /api/cards/:id/similar` | — | `SimilarTicket[]` | "Seen this before?": up to 5 finished tickets like this one, best first, each with `resolution`, `note` (plain text, up to 300 characters), `archived` and `parent` (its work card). Only titles and descriptions are compared, not resolutions. At least two distinctive words must match (one, if the ticket has only one), plus at least one word of this ticket's title. Work cards, cards in the Trash, the card itself and cards already linked to it are left out, and work cards get `[]`. |
| `GET /api/similar?title=&description=` | — | `SimilarTicket[]` | The same for a ticket that hasn't been created yet (Add ticket). `title` up to 300 characters, `description` up to 4000 (only the first 500 are used; the web app sends 600). |
| `GET /api/calendar?from=&to=` | — | `CalendarItem[]` | Local dates, inclusive, up to 100 days. Returns cards due, cards completed and work logged, each on its local day. Archived cards count; Trash and retracted work logs don't. |
| `GET /api/templates` | — | `RecurringTemplate[]` | |
| `POST /api/templates` | `TemplateBody` | `201 RecurringTemplate` | Runs the scheduler right away, so a template due today creates its card immediately. |
| `PATCH /api/templates/:id` | `UpdateTemplateBody` | `RecurringTemplate` | Resuming or changing the schedule restarts from today (no catch-up). |
| `DELETE /api/templates/:id` | — | `204` | Cards it created stay. |
| `POST /api/templates/:id/run[?force=1]` | — | `201 CardDetail` | "Create now". `409 open_instance` (body has `cardId`) while a card from it is still open, unless forced. The schedule is unchanged. |
| `POST /api/columns/:id/sort-by-priority` | — | `{orders}` | One-off sort: P0 → P3, then S1 → S4, unrated cards last. |

The scheduler runs at startup and every 10 minutes. On a template's day it creates one card in Triage, or skips (and notes
the date on the open card) if the previous card is still open. After downtime it handles only the latest missed
occurrence.

## Phase 4: backup, restore, card import

| Method & path | Body | Success | Notes |
|---|---|---|---|
| `GET /api/backup/export.json` | — | JSON file | **Admin.** `{format: "tower-tracker-backup", schemaVersion, appVersion, appTz, exportedAt, tables}`. Sessions, passwords and personal notifications are excluded. See [BACKUP-FORMAT.md](BACKUP-FORMAT.md). |
| `GET /api/backup/export.zip` | — | ZIP file | **Admin.** `data.json` plus `attachments/<card id>/<uuid>`. |
| `POST /api/backup/restore` | multipart `file` (.zip or .json), up to `MAX_IMPORT_MB` | `RestorePreview` | **Admin.** Builds and checks a new database; nothing live changes. The preview `token` is valid for 30 minutes. |
| `POST /api/backup/restore/:token/confirm` | `{confirm: "RESTORE"}` | `{restored, previousDb}` | **Admin.** Swaps the restored data in. The old database and attachments are kept in `/data/backups`. This server's people keep their passwords, roles and sessions (matched by username); see [BACKUP-FORMAT.md](BACKUP-FORMAT.md#whats-left-out). |
| `DELETE /api/backup/restore/:token` | — | `204` | **Admin.** Discards a staged restore. |
| `GET /api/backup/snapshots` | — | `{name, sizeBytes, modifiedAt}[]` | **Admin.** Files in `/data/backups`. |
| `POST /api/import/cards` | `{text?: string, data?: any, dryRun?: boolean = true}` | `200` preview / `201` result | See [CARD-IMPORT.md](CARD-IMPORT.md). All-or-nothing; `400` with `result` when any card is invalid. |

## Add ticket (Claude drafting)

| Method & path | Body | Success | Notes |
|---|---|---|---|
| `GET /api/ai/status` | — | `{enabled, model}` | `enabled` when `ANTHROPIC_API_KEY` is set. |
| `POST /api/ai/draft` | `{text}` (1–8000 chars) | `TicketDraft` | Asks Claude for `{title, description, impact, urgency, priority, severity, priorityReason, severityReason, labelIds, checklist, dueDate, kind, kindReason, parent, links}`. `parent` (an open work card) and `links` (`[{direction, card, reason}]`, open cards only, at most 5) are checked against the board; the prompt lists up to 50 open work cards and 100 recently updated open cards. Nothing is saved. `priority` is always `PRIORITY_MATRIX[impact][urgency]`; only existing labels are returned. 20 drafts per 10 minutes (`429 ai_draft_limit`). Errors: `503 ai_disabled`, `502 ai_bad_key`, `503 ai_rate_limited`, `503 ai_unreachable`, `503 ai_unavailable`, `422 ai_refused`, `502 ai_failed`. |
| `POST /api/ai/draft-many` | `{text}` (1–8000 chars) | `BulkDraft {cards, preview}` | "Describe several issues": Claude splits the text into cards in the [card-import format](CARD-IMPORT.md) (`cards`) and `preview` is the import's dry run. Nothing is saved; create them with `POST /api/import/cards {data: {cards}, dryRun: false}`. Counts as one draft; `422 ai_empty` when Claude finds nothing. |
| `POST /api/tickets` | `CreateCardBody` + `{checklist?: string[], links?: [{direction, cardId}], aiDrafted?: boolean}` | `201 CardDetail` | Creates the reviewed card (one checklist named "Checklist") and its links (all or nothing). History records `via: "Add ticket"` or `"Add ticket (Claude draft)"`. |

## Settings, submit page, automation (0.9)

| Method & path | Body | Success | Notes |
|---|---|---|---|
| `GET /api/settings` | — | `SettingsResponse` | Everyone signed in (it's redacted). General, submit page (including its `key`), Discord (the webhook is never returned, only `webhookSet` and a masked `webhookHint`), `notify` (`alerts` shared by every channel, and `channels.ntfy/gotify/webhook` with `set`, `hint`, `secretSet`, `events`, `lastDelivery`; addresses and secrets are never returned), `blockedColumnId`, and `teams: {enabled}`. |
| `PUT /api/settings/general` | `GeneralSettingsBody {ticketFormat, appUrl, claudeModel}` | `SettingsResponse` | **Admin.** `ticketFormat` must end with `{N}` and can't contain `%` or `_`. |
| `PUT /api/settings/teams` | `TeamsSettingsBody {enabled}` | `SettingsResponse` | **Admin.** Teams: assignees, Mine and Unassigned, watching, @mentions, the bell and personal notifications. Off by default (the `teams_settings` setting, in backups like the others). Off hides them in the app and deletes nothing: the routes for assigning and watching keep working. See "Who is told" under [Personal notifications](#personal-notifications-15) for what's written while it's off. |
| `PUT /api/settings/submit` | `SubmitSettingsBody {enabled, columnId, pageTitle, intro}` | `SettingsResponse` | **Admin.** Turning the page on the first time creates its key. |
| `POST /api/settings/submit/new-link` | — | `SettingsResponse` | **Admin.** A new key; the old link stops working. |
| `POST /api/settings/submit/reset-status-links` | — | `SettingsResponse` | **Admin.** A new signing secret; every status link handed out so far stops working. |
| `PUT /api/settings/resolutions` | `ResolutionReasonsBody {reasons}` | `SettingsResponse` | **Admin.** 1–12 reasons, each 1–40 characters, no duplicates (ignoring case). The first is the default. |
| `PUT /api/settings/discord` | `DiscordSettingsBody {webhookUrl, events, digestTime?, alertPriority?, alertSeverity?}` | `SettingsResponse` | **Admin.** `webhookUrl`: `null` keeps the saved one, `''` removes it; only `https://discord.com/api/webhooks/…` (or discordapp.com) is accepted. The optional fields keep their saved values when left out. |
| `POST /api/settings/discord/test` · `POST /api/settings/discord/digest-now` | — | `{ok, message, settings}` | **Admin.** Sends a test message / today's summary. |
| `PUT /api/settings/notify` | `NotifyAlertsBody {digestTime, alertPriority, alertSeverity}` | `SettingsResponse` | **Admin.** What counts as urgent and when the daily summary goes out, for every channel. |
| `PUT /api/settings/notify/ntfy` · `…/gotify` · `…/webhook` | `NotifyChannelBody {url, secret, events}` | `SettingsResponse` | **Admin.** `url` and `secret`: `null` keeps the saved value, `''` removes it. `url` must be `http(s)` without a user name or password; for ntfy it's the topic's address. A new `url` on another host forgets the saved secret unless one is sent too. `secret` is ntfy's access token, Gotify's app token (required to send) or the webhook's signing secret. |
| `POST /api/settings/notify/{ntfy\|gotify\|webhook}/test` · `…/digest-now` | — | `{ok, message, settings}` | **Admin.** Sends a test message / today's summary through that channel. `ok: false` with a message when it isn't set up or the send failed. `503` when the server runs without a notifier (tests). |
| `GET /api/request-types` | — | `RequestType[]` | |
| `POST /api/request-types` · `PUT /api/request-types/:id` | `RequestTypeBody` | `201` / `RequestType` | **Admin.** Questions: `{key, label, help, kind: short\|long\|choice\|multi\|datetime\|yesno, required, options}`; the title pattern may use `{summary}` and question keys. `labelIds`: the labels every ticket of the type gets (`400 validation` for an unknown one); left out, a new type gets none and an update keeps the saved ones. Before 1.5.0-rc.4 the body had `tagLabelIds` and `typeLabelId` instead; they're ignored now. |
| `PUT /api/request-types/order` · `DELETE /api/request-types/:id` | `{ids}` / — | `RequestType[]` / `204` | **Admin.** |
| `GET /api/tokens` · `POST /api/tokens` · `DELETE /api/tokens/:id` | — / `{name, canComplete, scope?, ringsBell?}` / — | `ApiTokenInfo[]` / `201 {token, info}` / `204` | The token is only in the create response. Delete revokes; deleted tokens (below) aren't listed. `scope` is `full` (default) or `read`; a `read` token only gets `GET /api/v1/summary` and never completes tickets. `ringsBell` (default false; ignored for `read` tokens and for members): its new tickets tell admins like submit-page tickets (`submitted`), with Teams on or off. A token belongs to whoever creates it (`owner: UserRef`) and acts for them; it stops working while they're deactivated. Members list and revoke only their own (someone else's is a `404`); admins see and revoke everyone's. |
| `POST /api/tokens/:id/delete` · `POST /api/tokens/delete-revoked` | — / `{mine?}` | `204` / `{deleted}` | Takes revoked tokens off the list for good. The row is kept, since history names the token, but it's never listed again. Deleting a working token is `409 token_active` (revoke it first); someone else's (for a member) or an already deleted one is `404`. `delete-revoked` deletes every revoked token you can see; `mine: true` limits an admin to their own. |
| `GET /api/public/submit/:key` | — | `PublicSubmitConfig` | **No session.** `404` when the page is off or the key is wrong. |
| `POST /api/public/submit/:key` | multipart: `data` (JSON `SubmitBody`) + up to 3 `screenshots` | `201 {ticketNo, statusPath}` | **No session**, but needs `X-Requested-With`. `429 rate_limited` (5 per 10 min per address, 30 per hour overall). `statusPath` is the new ticket's status page. The ticket gets the request type's labels; a `tagLabelIds` sent by a page opened before 1.5.0-rc.4 is ignored. |
| `GET /api/public/status/:id/:sig` | — | `PublicTicketStatus {ticketNo, title, submittedAt, state, resolution, changedAt}` | **No session.** `state` is `received`, `in_progress`, `waiting` or `done`; `resolution` is the reason only. The same `404` for a bad signature, a work card, a card in the Trash or the page being off. `429 rate_limited` past 60 a minute per address. |
| `GET /api/v1/summary` | — | `ApiSummary` | **API token only**, read-only tokens included. Ticket counts for dashboards; see [API-V1.md](API-V1.md#get-apiv1summary). |
| `POST /api/v1/cards` | one card in the import format + `dedupeKey?`, `event?` | `201`/`200 {status, card}` | **API token only** (`Authorization: Bearer tt_…`), not read-only ones (`403 forbidden`). See [AUTOMATION.md](AUTOMATION.md). |
| `POST /api/v1/hooks/uptime-kuma` | Uptime Kuma's webhook JSON | `{status, card}` | Query: `labels`, `priority`, `severity`, `column`. |

## Health

`GET /health` returns `200 {"status":"ok"}`, or `503` if the DB or `/data` is unusable. No auth.
