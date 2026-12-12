# 27: the party game

Assassin for Spencer's birthday. Each guest gets a card: one other guest to hunt, and two tasks, such as "Get them to hold your drink", to pick one from. Get your target to do your task, and they confirm: they're out, and you take over their card. The last one left wins. Spencer explains the rules in person, so the pages carry as few words as they can.

The game runs only on Spencer's home Wi-Fi, served straight from the Mac Studio. The website, `spencerstrelsov.com/27`, has only sign-in by name and the drink menu.

| Page | Where |
|---|---|
| Sign in, then the drink menu, with a note that the game needs the home Wi-Fi | `https://spencerstrelsov.com/27` |
| Sign in, add a photo, open your envelope: your target, and your task to pick | `http://192.168.4.56:2727/27` (the TV's QR code) |
| Drink menu, on either side | `/27/drinks` |
| Leaderboard for the TV | `/27/tv` |
| Host page (password), and Spencer's home-screen app | `/27/host`, and `https://studio.<tailnet>.ts.net:8427/27/host` from anywhere on the tailnet |

```
any network                                  the home Wi-Fi, or the tailnet
phone ─► spencerstrelsov.com/27              phone ─► http://192.168.4.56:2727/27
  │      GitHub Pages: sign-in, drinks       host ─► https://studio.<tailnet>.ts.net:8427
  └─► api27.spencerstrelsov.com                │      (Tailscale Serve, to 127.0.0.1:2727)
        Cloudflare, the stached tunnel         │      the game's pages and /api
        ▼                                      ▼
      Mac Studio, one Bun process as _party27 ─► SQLite in its home
        127.0.0.1:3927: the website's routes only
        *:2727: the game, private addresses only
```

## Where things live

| What | Where |
|---|---|
| Pages | `src/pages/Assassin.tsx` (the routes' chunk); in `src/assassin/`: `Guest.tsx` (sign-in, photo, envelope, card), `Framing.tsx` (the photo's circle, to move and zoom it in), `Menu.tsx` (the drink menu, and the website's page), `Tv.tsx`, `Host.tsx`, and `Paper.tsx` (the look every page shares) |
| The look | `src/assassin/assassin.module.css` |
| Drink menu | `src/assassin/drinks.ts`, the one file to edit: Spencer's list, in groups |
| Starter tasks | `src/assassin/tasks.ts`; the host page starts from them, can change them before a game, and goes back to them on Start over |
| The host's home-screen app | `public/27/host/manifest.json`, the icon `public/images/party27-host-v1-*.png` (drawn from `assassin-api/icon.html`), and the tags `vite.config.mts` writes into `build/27/host/index.html` |
| Server | `assassin-api/server.ts` (dependency-free Bun): both ports |
| Game rules | `assassin-api/game.ts`, with tests in `game.test.ts`, and a whole party over HTTP in `server.test.ts` |
| What the API answers, and how it reads names and lines | `assassin-api/views.ts`, shared with the site |
| Database schema | `assassin-api/migrations/*.sql`, applied as the server starts |
| Studio setup and deploys | `assassin-api/ops/install.sh` (once, as root), `assassin-api/ops/deploy.sh` (`make deploy-27`) |
| The game and the photos | on the Studio only, in `/Users/_party27/.config/party27/` |

## How the game works

- **The host lists the guests.** On `/27/host`, Spencer signs in with the host password and types the guests' names, one per line. A name can't be on the list twice (case, spacing and curly apostrophes don't count). Editing the list later keeps everyone still on it as they were. It can change during a game too, for late guests: they sign in, take their photo and play the next game. The game's players, in or out, stay on the list until it ends; the game refuses to take one off or rename them ("Bo is in this game. End the game first"), though fixing a name's case or spacing is fine.
- **Guests sign in by name.** A guest types their name as Spencer typed it; case, extra spaces and an iPhone's curly apostrophe don't matter. On the website any phone can sign in, for the drink menu; it checks the name again each time the page opens, and goes back to sign-in once the name is off the list. In the game each name works on one phone, which stays signed in; the host page's Sign out frees that name so the guest can sign in on another phone.
- **A photo at the first game sign-in, required.** Take photo opens the camera (`<input capture="user">`) and Choose photo the photo library. Nothing is sent yet: the photo shows in the portraits' circle, centered and just filling it, and the guest drags it and pinches to fit their face, then taps Use photo, or Retake to choose again. The live camera can't show the circle: `<input capture>` opens iOS's own camera, and the game's plain HTTP gets no `getUserMedia`. The page keeps the square the circle shows, shrinks it to 512 by 512 pixels and re-encodes it through a canvas, which turns it upright and drops its EXIF data, location included. The server keeps only a JPEG (it checks the first bytes) of 300 KB at most, in the game's database. It shows on the TV, on the host page and on the card of whoever hunts that guest.
- **The host starts a game** with the guests signed in to the game then; anyone later plays the next one. Everyone sits in one shuffled ring and hunts the next player still in. Each card holds its target and two different tasks from the host's list (at least 2, repeats dropped), shuffled; the list goes round again if there are more cards than tasks.
- **The envelope and the pick.** A guest sees a sealed envelope addressed to them until the start. Then a tap opens it: the card shows their target's photo and name, large, and the two tasks. They pick one and tap Lock it in, for good; from then on the card shows only that task. Each new card comes in a new envelope.
- **Claim and answer.** After the pick, "I got them" asks the target "Did <hunter> get you?". Yes: the target is out, and the hunter takes over the target's card, its target and its two tasks, and picks again, even if the target had picked. No: nothing changes. A guest who is out sees who got them. The last one in sees that they won.
- **The host page shows each card** of the players still in: whom they hunt, both tasks, and the one they picked.
- **Undo, end and start over.** The host page undoes the last kill (the one it shows, so a kill made since is never undone by mistake), which gives the hunter back the card they had, as they'd picked it. End the game goes back to setup; everyone stays signed in, with their photo. Start over, at the foot of the host page, is for after a test: it deletes every guest, photo, sign-in and game, as on a fresh install, and the tasks go back to the starter list. Phones signed in go back to sign-in, in the game and on the website. The host password stays. Undo, End the game, Start over and Sign out each ask first.
- **The leaderboard** (`/27/tv`) shows the guests signed in and a big QR code before a game. During a game it keeps who is out a secret: how many are left, big, and every player who started, with their photo and kills, most kills first, then by name; a player out looks just like one still in. Each kill fills the screen for 5 seconds with "One more out. 11 left.", with no name. `GET /api/board` sends only that during a game: no out flag and no kills. At the end it reveals the winner, the kills each player made and every kill in order with its task ("Ann got Bo: Get them to hold your drink"). An undo after the end takes it back to the game, secret again. It checks for news every 4 seconds, as do the guests' pages and the host page, while they're on screen. Its QR code opens the game at the Studio's home Wi-Fi address, which the server finds itself (`GET /api/address`, from its first private IPv4 address that isn't Tailscale's), so the TV can open the board from either address.

## The look

Every page has one look, **L'Appartement 1F**: a French bakery's menu card. Fine serif type (Cormorant Garamond, and Pinyon Script for handwriting, from Google Fonts), cream paper, ink, a double rule, a bordeaux wax seal and round portraits. `Paper.tsx` draws the frame and loads the fonts without holding up the page, so it shows in Georgia until they come. The colors are at the top of `assassin.module.css`; the paper's (`#f6efe2`) is also in `Paper.tsx`, `vite.config.mts` and the host app's manifest.

The host page counts what it needs from the game itself: who's on the list, signed in, still in, and who got whom. Nothing else is tracked.

## The host's home-screen app

The host page saves to an iPhone's home screen as its own app, "27 Host", with a wax-seal icon. It opens full screen on the host page.

- **Its address** is on the tailnet, so it works from anywhere the phone has Tailscale on: `https://studio.<tailnet>.ts.net:8427/27/host`. A Tailscale Serve entry on the Studio carries port 8427 to the game's port, `127.0.0.1:2727` (`tailscale serve --bg --https=8427 http://127.0.0.1:2727`; it stays across restarts). Serve is tailnet only, never Funnel. The guests keep the home Wi-Fi address.
- **To add it** on iOS 26: open the address in Safari, tap ⋯, then Share, then View More, then Add to Home Screen, then Add. Before iOS 26: tap Share, then Add to Home Screen. Open the app and sign in once with the host password: iOS keeps the app's storage apart from Safari's.
- **After a deploy**, close the app (swipe it away in the app switcher) and open it again to load the new pages. A new icon or name needs the app deleted and added again, and a new icon also needs a new file name (`v2`), since iOS keeps the one it saved.
- Its links (TV board, Drink menu, Guest page) open in Safari, since the app has no back button. The manifest's scope is `/27/host` only.

## Local development

`make phone` runs the server on a throwaway SQLite file, with its website port on 3926 and its game port on 2726 (loopback only), behind the rest of the site; the host password is `admin`. Vite sends `/assassin-api` to the website port and `/api` to the game port, and a dev server shows the game's side. For desktop-only work:

```sh
cd assassin-api && DATABASE_FILE=/tmp/27.sqlite ADMIN_PASSWORD=admin \
  ALLOWED_ORIGINS=http://localhost:5173 PORT=3926 GAME_PORT=2726 GAME_HOST=127.0.0.1 bun server.ts
bun run dev
```

The server reads its settings from the environment (on the Studio, `api.env`):

| Variable | What |
|---|---|
| `DATABASE_FILE` | the SQLite file |
| `ADMIN_PASSWORD` | the host page's password |
| `ALLOWED_ORIGINS` | comma-separated site origins allowed to call the website port |
| `PORT` | the website port, on 127.0.0.1: default `3927` (the Studio's) |
| `GAME_PORT` | the game port: default `2727` |
| `GAME_HOST` | the game port's address: default `0.0.0.0`, every interface. On `127.0.0.1`, the TV's QR code uses the page's own address |
| `SITE_DIR` | the site's build, whose pages the game port serves |

On spencerstrelsov.com the site calls `https://api27.spencerstrelsov.com` (`VITE_ASSASSIN_API` overrides it, and dev uses `/assassin-api`). Anywhere else it's the game, and calls `/api` on its own origin.

Checks: `bun run lint`, `bun run build`, and `cd assassin-api && bunx tsc && bun test`.

## The Studio

The game runs as `_party27`, a hidden service account made by `scripts/service-account.sh`: no admin rights, no password, no SSH, no keys. It runs from its own clone at `/Users/_party27/dev/homebase`, under the LaunchDaemon `me.strelsov.party27.api`, which starts at boot with nobody logged in. `ops/install.sh` starts and stops it through Stached's `stached-api/ops/launchd.sh`, which waits for launchd. Its website port listens on 127.0.0.1:3927; its game port on every interface at 2727, so phones on the home Wi-Fi reach it at the Studio's Ethernet address, `192.168.4.56`. The eero keeps that address for the Studio (a reservation in the eero app). The macOS firewall is off on the Studio, so nothing blocks the port.

- **Set up once** (root), from a checkout the operator owns, never the account's: `ssh -t personal-studio 'sudo ~/dev/homebase-party27/assassin-api/ops/install.sh _party27 <branch>'`. It makes the account, clones the repo, writes `api.env` once, and starts the daemon. Safe to re-run.
- **Deploy:** push the branch, then `make deploy-27`. It copies the game to `predeploy-*.sqlite`, checks out the branch in the account's clone, builds the site there (the game's pages are missing for the minute that takes), and restarts the server. No root needed: the operator (`sstrelsov-personal`) runs all of it as the account, and never runs the account's code as itself.
- **The host password** is `admin`, Spencer's pick, in the account's `api.env`. To change it, edit that line as the account (`sudo -u _party27`), then restart the server, or `make deploy-27`.
- **Health:** on the Studio, `curl -s http://127.0.0.1:3927/health` and `curl -s http://127.0.0.1:2727/api/health`; from anywhere, `https://api27.spencerstrelsov.com/health`. Logs: `tail /Library/Logs/party27/me.strelsov.party27.api.log` (a folder of root's that the account writes only its log in, since launchd may open it as root; the operator reads it through the account's group).

## Cloudflare

The `stached` tunnel carries `api27.spencerstrelsov.com` to `127.0.0.1:3927`, as a published application route on the tunnel (Networking, Tunnels, stached, Routes). Nothing routes to the game port, 2727. The tunnel is outbound only, so nothing on the Studio is exposed.

## Security

- The host password is `admin`, by Spencer's choice: the host page answers only on the game port, so only phones on the home Wi-Fi or the tailnet can try it. A guest on the home Wi-Fi who guesses it can act as host. Guest names aren't secret either, so anyone who knows a guest's name can sign in as them on the website, which only shows the drink menu. In the game, a name works on one phone, so whoever takes a name first holds it until the host signs that phone out.
- The website port answers only `/health` and `/login`, so the internet can't reach the game through the tunnel. It allows browsers only from the site's origins, caps request bodies at 16 KB, and identifies clients by Cloudflare's `CF-Connecting-IP`, which only the tunnel can set, because it listens on loopback.
- The game port answers only private, link-local and Tailscale addresses (Tailscale Serve's requests come from 127.0.0.1), and refuses any request carrying Cloudflare's headers. It's plain HTTP on the home Wi-Fi, which encrypts each phone's traffic to the router; the tailnet address is HTTPS. It caps photos at 300 KB and other bodies at 16 KB.
- Each port limits a client to 1,200 requests a minute and 60 a minute on the host's routes. Through Tailscale Serve every phone is one client, 127.0.0.1.
- Tokens and photo ids are 128 random bits. Queries are parameterized.
