# Maxtech Innovate

A project marketplace and learning hub for clients, programmers, and learners. The MVP uses Express, Node.js built-in SQLite, vanilla JavaScript, locally-built Tailwind CSS, and Socket.IO.

## Features

- A scrollable public landing page with role overviews, platform features, workflow steps, and role-aware registration shortcuts.
- Role-aware accounts for clients, programmers, and learners.
- Client project posting, programmer applications, and client-led project awards.
- A developer marketplace where programmers publish live project links with a visible asking price; clients can privately contact the owner without checkout or payment processing.
- Private real-time messaging with typing indicators, up-to-2-minute voice notes available to both the client and assigned programmer, and one-to-one WebRTC voice calls for assigned project members.
- A members-only social feed for text updates, project links, and image posts (no video uploads).
- Home dashboard with featured projects, trending skills, community activity, recommended members, and learning shortcuts.
- Feed search and topic filters, reactions, threaded comments, bookmarks, member follows, and activity notifications.
- Public member portfolios with editable headlines, skills, profile links, and project reviews.
- Project category discovery, shared milestones with progress tracking, completion, and client reviews.
- Image and voice-note attachments with delete-for-everyone message tombstones in project chat.
- Private one-to-one admin-to-member conversations: only the selected member and the administrator who opened the conversation can read its image/voice messages. Both participants can send voice notes; typing indicators, delete-for-everyone, and admin-initiated voice calls are supported.
- A learning hub with curated programming and cybersecurity resources.
- Email verification and single-use, expiring password-reset links over SMTP.
- An administrator dashboard for platform metrics, paginated account search, profile/role updates, account blocking/deletion, and community-post review. Deleting a non-admin account anonymizes its profile and frees its email for registration while retaining content under a deleted-user label.
- Profile pictures stored in SQLite, restricted to JPEG, PNG, or WebP and capped at 2 MB.
- Rate-limited account endpoints, HttpOnly session cookies, origin validation, security headers, and database-backed account authorization.
- Layered per-IP request limits, per-account failed-login throttling, bounded WebSocket signaling/message events, and capped multipart fields/uploads.

## Requirements

- Node.js 22.13 or newer and npm.
- SMTP credentials to deliver verification and password-reset emails.
- Microphone access and HTTPS (or `localhost`) for voice calls.

## Run locally

1. Install dependencies:

   ```powershell
   npm install
   ```

2. Copy `.env.example` to `.env`, then set the required values. Generate a strong secret in PowerShell and keep it stable between restarts:

   ```powershell
   Copy-Item .env.example .env
   node -p "require('node:crypto').randomBytes(48).toString('base64url')"
   ```

   Paste the generated value as `JWT_SECRET` and edit `.env` to add your SMTP host, credentials, sender, and app URL. `npm start` loads `.env` automatically. Do not commit real SMTP credentials or JWT secrets. Configure `APP_BASE_URL` to the exact public origin when deploying behind a proxy; use HTTPS in production.

3. Start the server and build the local Tailwind stylesheet:

   ```powershell
   npm start
   ```

4. Open [http://localhost:3000](http://localhost:3000).

The SQLite database is created at `data/maxtech_innovate.sqlite`; schema changes are additive, and existing accounts are treated as verified so they can continue to sign in. The provided `logo.jpeg` is served from the project root.
Set `DB_PATH` to an alternate absolute path if you need to run an isolated local instance.

Without SMTP configuration, account registration is disabled and verification/reset emails cannot be delivered. The application never prints reset or verification tokens to logs.

## Create the first administrator

Register and verify a normal account, stop the server, then grant admin status using its email:

```powershell
node scripts\grant-admin.js verified-user@example.com
npm start
```

Admin status is stored separately from the public account role and cannot be selected through registration. The script only promotes an active, verified account. Admins can disable or re-enable accounts from the dashboard; disabling an account revokes its sessions. Admins can also delete non-admin accounts. Deletion scrubs personal profile/authentication data, revokes sessions, and releases the email for a new registration; existing posts and messages remain attributed to a generic deleted-user label. Admin accounts and the current admin cannot be deleted from this control.

## Test the main workflow

1. Configure SMTP, register a client, and use the emailed verification link.
2. Sign in, post a project, and sign out.
3. Register and verify a programmer account, express interest, then sign back in as the client and award the project.
4. Open the awarded project's chat in both accounts to test text/image/voice-note messaging and typing indicators. Voice notes are limited to 2 minutes and 5 MB. Either participant can remove their own messages for everyone. Voice calls and voice-note recording require microphone permission.
5. Register a learner to browse the programming and cybersecurity learning hub.
6. Visit **Home** to share a text update, project link, or image with the community. Search/filter the feed, react, comment/reply, bookmark posts, follow members, and review notifications. Video uploads are not supported.
7. Visit **My profile** to upload a picture and add a professional headline, bio, skills, and portfolio URL. Open member profiles to see public posts and reviews.
8. Assign a project, open its **Workspace**, and create milestones with due dates. Update milestone progress, complete the project, and leave the programmer a review.
9. Open **Marketplace** as a programmer to publish a project demo or page, its asking price, description, category, and skills. Manage active listings from **My listings**. Sign in as a client to browse, filter, and contact a developer; the private inquiry appears in both users’ **Messages** pages. No payments are processed by the marketplace.
10. Visit **Admin** after granting admin status to review metrics/posts, update or block accounts, or start a private direct conversation. Admin voice calls are initiated by the admin and must be accepted by the member.
11. Use **Forgot password?** to request a reset email, then open its one-time link and set a new password.

## Database

`db.js` initializes and migrates these SQLite tables:

- `users`: account/profile data, bcrypt password hashes, verification and reset token hashes, active/deleted/admin flags, session version, and optional avatar image data.
- `projects`: client, assigned programmer, description, budget, skills, and open/assigned status.
- `interests`: unique project/programmer pairs.
- `messages`: project, sender, text, optional image/voice-note data, and timestamp.
- `feed_posts`: member posts with optional image and project link.
- `developer_projects`: programmer-owned showcase listings with an HTTP(S) project link, visible price, category, and skills.
- `member_follows`, `post_reactions`, `post_comments`, `saved_posts`, and `notifications`: social interactions and member activity.
- `project_milestones` and `project_reviews`: project progress, completion feedback, and member ratings.
- `direct_conversations` and `direct_messages`: private administrator conversations and client-to-programmer marketplace inquiries, including image/voice-note message history.

Back up the `data` directory regularly. Never expose or serve the SQLite database file directly. New tables and columns are added through additive startup migrations.

## Security and deployment notes

- Passwords use bcrypt; new passwords must be at least 12 characters and no more than 72 UTF-8 bytes.
- Site and API requests are rate-limited; login attempts are additionally limited by a hash of the normalized account email. Socket handshakes validate the configured origin, and chat/call events have per-user throttles.
- Verification links expire after 24 hours; password reset links expire after one hour. Only token hashes are persisted.
- Session JWTs are stored in HttpOnly, SameSite=Strict cookies; authorization checks current active, verified, admin, and token-version state in SQLite.
- Helmet headers, a restrictive Content Security Policy, no-store API responses by default (with private avatar caching), bounded request timeouts, and generic malformed-request errors reduce common web attack surfaces. SQL statements use bound parameters; user text is HTML-escaped before rendering.
- Keep HTTPS, a stable high-entropy `JWT_SECRET`, SMTP credentials, and database backups in deployment configuration, not source control. The server rejects missing, short, and common placeholder JWT secrets at startup.
- The built-in rate-limit store is process-local. Use a shared store when running multiple server instances, and configure any reverse proxy to pass only trusted client addresses; never trust arbitrary forwarded-IP headers.
- Voice uses WebRTC and a public STUN server. Networks that block direct peer connections may require an appropriately secured TURN relay. Calls are not recorded.
