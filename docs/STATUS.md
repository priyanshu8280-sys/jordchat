# Status

DONE = built and tested. PARTIAL = built but incomplete or not fully tested. NOT STARTED = nothing exists. Buttons for unfinished features are left out of the app.

| Feature | Status | Notes |
|---|---|---|
| Register, log in, username check | DONE | No phone or email |
| Argon2id passwords, rotating sessions, rate limits | DONE | |
| Recovery codes, change password | DONE | |
| Device list, log out one, others or all | DONE | |
| Login alerts and account activity | DONE | Alert shows only while another device is open |
| Lookalike name blocking, verified tick | DONE | Tick is given from the server command line |
| One-to-one encrypted text chat | DONE | |
| Offline queue, no loss, no duplicates | DONE | |
| Sent, delivered, read, typing, online, last seen | DONE | |
| Unread counts, new messages line, chat search by name, contacts | DONE | |
| Block and unblock | DONE | |
| Profile photo with crop, change and remove | DONE | Seen by any signed-in person who has not been blocked |
| Light and dark themes, phone and PC layout | DONE | |
| Installable app, opens offline | PARTIAL | Tested in Chrome only |
| Speed on real phones | PARTIAL | Measured in emulation only |
| Safari, Firefox, iPhone | PARTIAL | Built for them, not tested |
| Screen reader use | PARTIAL | Labels and keyboard tested, no screen reader run |
| Proof-of-work sign-up, passkeys, MFA, App Lock | NOT STARTED | Phase 2 |
| Video, documents, voice notes | NOT STARTED | Phase 2 |
| Groups and channels: posts, photos, unread, mute, search | DONE | Only admins make them |
| Hold menu: react, reply, copy, forward, star, select, info, pin, vote, delete | DONE | In private chats: no pin or vote |
| DM to admin: sends the post and an automatic message | DONE | One contact per group |
| Group QR codes, scanner, join link | DONE | Tested with a simulated camera, not yet with a real phone |
| Member ID and personal QR code | DONE | Opens the member for admins only |
| Members reach only admins and trusted people | DONE | The owner can change this under Overview |
| Clear chat, locked backup, recovery with admin approval | DONE | Text only, kept 180 days |
| Refresh button | DONE | Also loads a new version of the app |
| Lists, swipe to mark read or mute | DONE | Swipe is for touch screens, hold or right click works everywhere |
| Admin panel: group rules, people, suspend, remove and let back in, overview, log | DONE | Opens with the password for 30 minutes |
| Photos in private chats | DONE | One per message, about 120 KB each |
| Edit a message, archive, report | NOT STARTED | |
| Notifications when closed, search in messages | NOT STARTED | |
| Leader and moderator roles, invite links, join requests, ban expiry, rejoin requests | NOT STARTED | An admin lets people back in by hand today |
| Post analytics, risk scoring, MFA for admins | NOT STARTED | Seen counts exist |
| Backups, load test, outside security test, going live | NOT STARTED | Phase 5 |
| Calls, native apps | NOT STARTED | After launch |
