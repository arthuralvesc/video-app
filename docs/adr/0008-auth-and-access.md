# 0008. Sign-in and permissions

- **Status:** Accepted
- **Date:** 2026-12-13

## Context

Individual users, about ten at first, share one library. Everyone signed in can watch everything, but only owners can change their own videos. There are no organizations, roles or private videos.

## Decision

Use **Clerk**: `@clerk/nextjs` in the web app and `@clerk/backend` in the API.

- Every API route requires a valid Clerk token, except the health check.
- The API makes every permission decision. The web app only hides buttons.
- **Sign-up is open:** anyone can create an account.

| Action | Who |
|---|---|
| Upload a video, see own usage | Any signed-in user |
| List, watch, search, ask | Any signed-in user, once the video is ready |
| See progress or failure | Owner |
| Edit title and description, delete, retry | Owner |

- A video that isn't ready is reported to non-owners as not found, so its existence isn't revealed.
- Trying to change someone else's ready video is refused as forbidden.

## Consequences

- The rules are few enough to test completely.
- Anyone who signs up can watch every ready video, upload, and trigger paid AI calls. Nothing in the app limits that cost. Clerk's Invite-only mode can be turned on later without changing the app's permission rules.
- Signed playback links work for whoever holds them until they expire, within 3 h.
- Moving to organizations later would require adding an owner group to every video.

## To settle

- **Account removal.** What happens to a person's videos when their Clerk account is deleted isn't defined. Until it is, the videos stay and nobody can edit or delete them in the app.

## Alternatives considered

- **Clerk Organizations:** built for teams, and not needed for individual users.
- **Invite-only sign-up:** safer for a shared library, but not chosen.
- **Public viewing:** anonymous visitors could trigger paid AI calls.

**Spec criteria:** AC-1 to AC-6
