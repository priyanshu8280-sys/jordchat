# JordChat

Private, independent chat for the JORD SHIVAM YT community. See [status](docs/STATUS.md) and [security](docs/SECURITY.md).

## Try it on your computer

Install Docker Desktop, open a terminal in this folder and run:

```bash
docker compose up --build
```

Open http://localhost:8080. To be two people at once, use a normal window and a private window.

## Make yourself the owner

Register any username first (names like "jordshivam" are reserved so nobody can fake them). Then:

```bash
docker compose exec app node server/src/admin-cli.ts owner yourusername
docker compose exec app node server/src/admin-cli.ts name yourusername Jord Shivam
docker compose exec app node server/src/admin-cli.ts username yourusername jordshivam
```

`suspend` and `restore` work the same way.

## Put it online for free

This gives one link that opens as a website on a PC and installs as an app on Android. It uses Render for the app and Neon for the database.

1. On neon.com, make a project and copy its connection string.
2. On render.com, choose **New, Blueprint**, pick this GitHub repository, and paste the connection string as `DATABASE_URL`.
3. Open the link Render gives you. On Android, use Chrome's menu, then **Add to home screen**.
4. To become the owner, register, then run this in Neon's SQL Editor with your own username, and reload JordChat:

```sql
UPDATE users SET role = 'owner', verified = true, display_name = 'Jord Shivam' WHERE username = 'yourusername';
```

5. Open **Settings, Admin panel** and type your password. Under **Groups**, open **Main Group** and set who **DM to admin** goes to.

6. Under **Recovery**, make the backup code and keep it safe. Without it, cleared chats cannot be recovered.

To erase all accounts, chats and posts and start again, run [docs/start-fresh.sql](docs/start-fresh.sql) in Neon's SQL Editor. This cannot be undone.

This is for trying it out. The free app sleeps after 15 quiet minutes and takes about a minute to wake. Anyone with the link can register.

## For developers

Node 22.18+, PostgreSQL 16. `npm ci`, `npm run build`, `npm start`. Settings are environment variables, listed in `server/src/config.ts`.

| Command | What it does |
|---|---|
| `npm test` | Server and encryption tests. Needs `TEST_DATABASE_URL`. |
| `npm run e2e` | Real browser tests. Needs Playwright installed globally, `NODE_PATH` set to `npm root -g`, and `E2E_DATABASE_URL`. |
| `node e2e/speed.cjs` | Frame times on a slowed-down phone size. Run it alone. |
| `node e2e/screenshots.cjs` | Pictures of the running app. |

`server/` is the API and live connection. `web/src/engine.ts` keeps a device in sync, `web/src/crypto.ts` is the encryption, the rest of `web/src` is screens.
