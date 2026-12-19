# Watch the stream in Discord (Activity)

Last verified: 2026-12-19

When the club goes live on Twitch, the go-live card in Discord gets a **Watch in Discord** button. It is an invite to a voice room the bot creates for the stream (named `🔴｜<club> Live · <game>`, voice status `🔴 LIVE NOW ON TWITCH`) that opens an Activity
(`next/stream/activity/`, published at `/activity/`) playing the club's stream for everyone in that channel: live video from the club's own relay when it is reachable, Twitch's live preview image when it is not, with the club's stream alerts and goal bars drawn on top. Members and above can also run **`/watchlive`** any time: they get the button privately (visitors who are not members are told members only).

A bot cannot open an Activity by itself: Discord only launches one from a person clicking an invite or a command. The button is the closest automatic version.

## How it works

| Piece | Where |
|---|---|
| Voice room | Created by the bot when the club goes live (`roomTick` in `bot/streamwatch.js`), status set via PUT /channels/{id}/voice-status, deleted 15 minutes after the stream ends (a short drop-out keeps it). The id lives in `meta` key `stream_watch_room`. Optional: purpose `stream_watch` (`/setup channel`, a voice channel or category) says which category the room is made in; nothing needs configuring. |
| Invite | `bot/streamwatch.js` `watchInvite`: POST /channels/{id}/invites with target_type 2 and the core app id; the bot needs Create Invite on the room. |
| Go-live card | `bot/streamalerts.js` `checkLive`: only the club's own (main) Twitch source gets the button; contributors do not. An invite failure never blocks the post. |
| Command | `/watchlive` (members and above; replies only to the person who ran it), `bot/streamwatch.js` `watchCommand`, defined in `bot/commanddefs.js`, routed in `bot/worker.js`. |
| Activity page | `next/stream/activity/` (index.html, activity.js, activity.css), the bundled SDK `vendor-discord-sdk.min.js` (@discord/embedded-app-sdk 2.5.0, MIT), the bundled player `vendor-hls.light.min.js` (hls.js 1.7.5 light build, Apache-2.0), channel from `config.json` `streams.twitch` via `phoenix/build.mjs`. |
| Relay | `relay/` (MediaMTX settings, pull script, installer, start script). See "Relay" below. |
| Alert layer | The overlay page (`next/stream/overlay/`), copied into the Activity folder by `phoenix/build.mjs` as `activity/overlay/`. Alerts and goal bars only; clip playback needs a Twitch frame that Discord blocks. Optional look: `config.json` `streams.overlay` = the `cfg` value of an Overlay Studio link (`false` switches the layer off). |
| Tests | `tests/streamwatch.test.mjs`, `tests/relay.test.mjs`, `tests/activitysim.test.mjs` |

## State on 2026-12-19 (handoff)

- **Works on this PC, in the simulator, under Discord's real page rules:** the Activity plays live video from the relay with the alert layer on top (first picture after about 7 seconds, 1920x1080, no re-encoding, CPU near 0%). Tested with a stand-in live channel because the club was offline.
- **Not yet working inside real Discord.** Two things are missing, both the owner's: a public HTTPS address for the relay (nothing has been opened to the internet) and the URL mappings below.
- **The "Watch in Discord" button on the live alert already exists** (go-live card and `/watchlive`); nothing was changed there.
- **Not run inside Discord.** The club was offline, so there is no watch room, and until the mappings exist the Activity can only show "preview image did not load". Opening it would also have put the owner's account in a voice channel for no new information.

## Developer Portal: URL mappings (owner steps)

Discord Developer Portal, the core app, Activities, URL Mappings. Prefix on the left, target on the right, no `https://`.

| Prefix | Target | For | State |
|---|---|---|---|
| `/` | `devroadtosucces15-boop.github.io/Phoenix-Fire/activity` | The Activity page (the folder, not the site root) | Done 2026-11-21 |
| `/relay` | the relay's public host, for example `pc-name.tailnet-name.ts.net` or `watch.your-domain.example` | Live video | **To add** once a public address exists ("Public address" below) |
| `/preview` | `static-cdn.jtvnw.net` | The fallback preview image | **To add** (checked 2026-12-19: Discord answers 404 for it) |
| `/chat` | `irc-ws.chat.twitch.tv` | Sub, raid and bits alerts read from Twitch chat | **To add** for the alert layer |
| `/feed` | the Worker host (`phoenix/worker-host.json`) | Follow alerts, only if the club feed is switched on in the Overlay Studio | Optional |
| `/twitch` | `player.twitch.tv` | Not used any more | Can be removed |

Activities stay enabled (Web, iOS, Android; done 2026-11-21). The bot keeps Manage Channels, Create Invite and Set Voice Channel Status, and the club's Twitch source is added with `/streamalerts add` (source Main club).

## Why Twitch's own player cannot be shown (asked again 2026-12-19)

The request was: load the site's live page in the Activity, give the Twitch embed `parent=<app id>.discordsays.com`, and map `player.twitch.tv` and `twitch.tv`. The mappings would be `/twitch` to `player.twitch.tv` (exists) and one more prefix to `twitch.tv`. It cannot work, and this is now read from Discord itself, not only from the simulator:

- `curl -I https://<app id>.discordsays.com/` (and the same for `/.proxy/twitch/...`) returns Discord's Content-Security-Policy. Scripts are allowed from the Activity's own address (or with Discord's one-time nonce) only; frames, workers and connections only reach the Activity's own address.
- Twitch's player page names its script host itself (`assets.twitch.tv`), so those scripts are refused whatever is mapped. A mapping changes where `/.proxy/<name>/` points; it does not rewrite addresses inside Twitch's page.
- Serving a rewritten copy of the player from our own address was tried on 2026-11-23 (branch `pf-twitch-proxy`): the player's frame loads, then playback stops at Twitch's bot check. Not pursued.

## Relay (`relay/`)

The PC pulls the club's Twitch stream and serves it as HLS; the Activity plays that through `/.proxy/relay/`.

| Piece | What it does |
|---|---|
| `relay/install.sh` | Downloads the pinned MediaMTX release into `relay/bin/` (not committed) and checks it against the release checksums. Needs `yt-dlp` and `ffmpeg` (both already on the PC). |
| `relay/start.sh` | Starts MediaMTX with `relay/mediamtx.yml`. Listens on `127.0.0.1` only: RTMP 1935 (in), HLS 8888 (out). Stop with Ctrl+C. |
| `relay/pull.mjs` | Started by MediaMTX when the first viewer asks, stopped 30 seconds after the last one leaves. `yt-dlp` finds the playlist, `ffmpeg -c copy` passes video and sound through untouched (no re-encoding: the graphics card is not used). Channel from `config.json` `streams.twitch`. `RELAY_CHANNEL=name` overrides it for a test; `RELAY_FORMAT` picks the quality (default 720p or lower when Twitch offers it). |

Try it on the PC: `relay/start.sh`, then `node tools/activity-sim/server.mjs` and open the address it prints in Chrome (the simulator maps `/relay` to `http://127.0.0.1:8888`). Add `?demo=1` to see sample alerts.

Things to know:
- The relay is one Twitch viewer. When it starts pulling, Twitch can show its "Commercial break in progress" card for the first seconds (seen in the test).
- Delay is a few seconds more than Twitch (plain HLS, 2-second pieces), chosen because it has to pass two proxies.
- The page asks for `index.m3u8?cookieCheck=1`. Asked plainly, MediaMTX answers with a redirect to a root path, which falls outside Discord's mapping.
- Video starts silent (browsers refuse sound without a tap); the **Sound on** button is one tap.

## Public address (owner decision, nothing is open yet)

Discord can only reach the relay over public HTTPS. Only port 8888 (the HLS output, read-only) would be published. Anyone who has the address could watch, which is the same picture as the public Twitch stream. The PC has to be on, with `relay/start.sh` running, while the club streams.

| Way | Needs | Good | Bad |
|---|---|---|---|
| Tailscale Funnel | Tailscale is already installed. Signed in on this PC, HTTPS certificates and Funnel switched on in the Tailscale admin console, then `tailscale funnel 8888`. | Free, and the address stays the same, so the `/relay` mapping is entered once. | Funnel has bandwidth limits Tailscale sets and does not let you change; it may not carry 20 to 50 viewers. |
| Cloudflare Tunnel, quick | Install `cloudflared`, run `cloudflared tunnel --url http://127.0.0.1:8888`. No account. | Two minutes, good for a first real test. | A new random address every start, so the `/relay` mapping must be changed each time. |
| Cloudflare Tunnel, named | `cloudflared`, a Cloudflare account and a domain on it (a `workers.dev` name cannot be used). | Stable address, made for traffic. | Needs a domain. Check Cloudflare's terms before leaning on its cache for video. |

**Upload is the limit, and it is the heavy part.** Every viewer downloads the full stream from this PC. Without re-encoding the relay cannot make it smaller: viewers times stream bitrate. At about 6 Mbps (a usual 1080p console stream) that is about 120 Mbps for 20 viewers and 300 Mbps for 50; at 3 Mbps (720p), 60 and 150 Mbps. Twitch only offers smaller versions on channels where it transcodes, which is not guaranteed. If the home upload is below that, the choices are fewer viewers, or one CPU re-encode to 480p at about 1 Mbps (20 to 50 Mbps for 20 to 50 viewers; the 8-core CPU can do it, the graphics card stays unused). That re-encode is not built; it is the owner's call. Measure the real bitrate the first time the club is live (`ffprobe http://127.0.0.1:8888/live/index.m3u8`).

## To finish (in order)

1. Owner: say yes to one public address and start it. 2. Owner: add the `/relay`, `/preview` and `/chat` mappings. 3. When the club is live: `relay/start.sh` on the PC, press **Watch in Discord**, read the status line under the video (it names each step and anything Discord blocks). 4. Fix what that shows; update this file.

## Activity simulator (`tools/activity-sim/server.mjs`)

A local stand-in for Discord's Activity sandbox, so changes can be tried and fixed without a deploy and without Discord: `node tools/activity-sim/server.mjs [--port 5173] [--csp strict|off] [--strip-frame] [--map name=host]`, then open `http://1234567890123456789.discordsays.localhost:5173/` in Chromium. It serves the Activity folder as the root mapping, maps `/.proxy/<name>/` to another host (defaults: `twitch` to `player.twitch.tv`, `preview` to `static-cdn.jtvnw.net`, `relay` to `http://127.0.0.1:8888`), stubs the Embedded App SDK, sends Discord's real Content-Security-Policy as read from the live Activity address on 2026-12-19 (compare with `--csp off`), also serves the overlay page at `/overlay/` the way the build copies it, and logs every request at `/__sim/log` (a root-path file the player asks for shows up as a 404). Tests: `tests/activitysim.test.mjs`.

## Not verified

Nothing here has run inside real Discord yet. Open points for the first real run: whether Discord's proxy passes the relay's playlist and video pieces at a steady pace, whether it accepts the WebSocket to Twitch chat through `/chat`, and how the page behaves on the phone apps (iPhone plays HLS by itself; Android uses the bundled hls.js). The simulator does not proxy WebSockets, so the chat mapping is untested there too.
