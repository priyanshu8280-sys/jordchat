# Security

No app is unhackable. This page says what JordChat protects today and what it does not.

## What is protected

- **Private messages** are end-to-end encrypted with Olm and Megolm, from the Matrix project's Rust library (`matrix-sdk-crypto-wasm`). We wrote no cryptography. The server refuses unencrypted messages.
- **Forward secrecy:** each message uses a new key. The chat key is replaced after 100 messages, 7 days, or when a device is removed.
- **Tampering:** a changed, relabelled or moved message will not open.
- **Passwords** are Argon2id hashes (64 MB, 3 passes). Session tokens and recovery codes are stored only as hashes.
- **Sessions** use cookies that page scripts cannot read. Tokens change every 15 minutes in use. Reuse of an old one ends the session.

## What is not protected

- **The server delivers the app.** Someone who controls the server could send altered code. Native apps will reduce this.
- **The server hands out public keys.** A hacked server could add a false device. People can detect this by comparing safety codes. There is no automatic warning yet when a code changes.
- **Megolm trade-off:** someone who steals one device's current chat key can read later messages until that key is replaced.
- **Groups and channels** are not end-to-end encrypted. The server stores posts so new members can read them, and the app says so.
- **Group QR codes** let in anyone who has one. Make a new code to stop an old one. Removed people cannot use any code.
- **Lists** are stored on the server by name, so they work on every device.
- **Asking about an ID** sends a copy of the post inside the encrypted private chat.
- **Profile photos** are not end-to-end encrypted. The server stores them, and signed-in people can see them unless blocked.
- **Metadata:** the server knows who talks to whom, when, message sizes, IP addresses and online times.
- **An unlocked device:** saved messages on the device are not separately encrypted until App Lock exists.
- **Chat backup:** once the owner switches it on, each device also locks a text copy of private chats for the backup vault, including messages deleted or cleared later. Whoever holds the backup code **and** can reach the stored copies can read them. The server releases a copy only while that person has a recovery request waiting, logs it, and shows it in their account activity. Someone with direct database access and the code could go around that. Users are told about the copy in the app.
- **Backup code:** it never reaches the server. If it is lost, no copy can be opened. Copies are erased after 180 days.
- **Database encryption and backups** depend on the hosting, which is not set up yet.

## Threats

| Threat | Today | Still to do |
|---|---|---|
| Account takeover, password guessing | Argon2id, limits per person and address, login alerts, activity log | Passkeys, MFA |
| Session theft | HttpOnly, Secure, SameSite cookies, rotation, reuse detection, remote logout | |
| Replay | One-time message IDs, unique in the database and sealed inside the message | |
| API abuse, denial of service | Size limits, request limits, limited password hashing | Protection in front of the server |
| Database theft | Messages unreadable, passwords and tokens hashed | Encrypted backups |
| Privilege escalation | Every request checks membership or role on the server. Admins cannot raise anyone or change the owner. Tested per route | |
| Unauthorised admin access | Admin role plus the password again every 30 minutes. The first owner needs a secret code set in the hosting | MFA |
| Message tampering | Rejected by encryption | |
| Cross-site attacks (XSS, CSRF) | Strict content policy, escaped output, Origin check | |
| SQL injection | Parameterised queries only | |
| Malicious uploads | Pictures only: redrawn on the device, JPEG only, size checked, served as pictures only | Encrypted attachments, separate address |
| Spam, bots | New-chat and message limits, sign-up limit per address | Proof of work, risk scores, reports |
| Impersonation, social engineering | Verified tick, lookalike names refused, warning in unverified chats | Reports |
| Insider misuse | Admins cannot read messages, every admin action is logged | A log the database owner cannot edit |

A stranger making 100 wrong guesses in an hour can delay logins to one account for up to an hour. People already signed in are not affected.
