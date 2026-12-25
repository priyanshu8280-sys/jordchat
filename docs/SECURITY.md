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
- **Profile photos** are not end-to-end encrypted. The server stores them, and signed-in people can see them unless blocked.
- **Metadata:** the server knows who talks to whom, when, message sizes, IP addresses and online times.
- **An unlocked device:** saved messages on the device are not separately encrypted until App Lock exists.
- **Lost devices:** message history is not backed up. Logging out erases it.
- **Database encryption and backups** depend on the hosting, which is not set up yet.

## Threats

| Threat | Today | Still to do |
|---|---|---|
| Account takeover, password guessing | Argon2id, limits per person and address, login alerts, activity log | Passkeys, MFA |
| Session theft | HttpOnly, Secure, SameSite cookies, rotation, reuse detection, remote logout | |
| Replay | One-time message IDs, unique in the database and sealed inside the message | |
| API abuse, denial of service | Size limits, request limits, limited password hashing | Protection in front of the server |
| Database theft | Messages unreadable, passwords and tokens hashed | Encrypted backups |
| Privilege escalation | Every chat request checks membership. Outsider tests on each route | Role tests with groups |
| Unauthorised admin access | No admin web access exists. Owner commands need the server itself | Dashboard with MFA |
| Message tampering | Rejected by encryption | |
| Cross-site attacks (XSS, CSRF) | Strict content policy, escaped output, Origin check | |
| SQL injection | Parameterised queries only | |
| Malicious uploads | Only profile photos: redrawn on the device, JPEG only, 100 KB, size checked, served as pictures only | Encrypted attachments, separate address |
| Spam, bots | New-chat and message limits, sign-up limit per address | Proof of work, risk scores, reports |
| Impersonation, social engineering | Verified tick, lookalike names refused, warning in unverified chats | Reports |
| Insider misuse | Admins cannot read messages, owner commands are logged | Add-only audit log |

A stranger making 100 wrong guesses in an hour can delay logins to one account for up to an hour. People already signed in are not affected.
