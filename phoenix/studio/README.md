# Player Studio on the website (owner only)

`player-studio.html` is published by `phoenix/build.mjs` at `<site>/player-studio.html`. It is Phoenix only.

## How it works

The studio itself (image steps, accounts, templates, photos, results) runs on the owner's computer. That computer opens one
WebSocket out to the Worker (`bot/studiobridge.js`, Durable Object `StudioBridge`) and keeps it open. The website page talks
to the same object. An approval click travels down that line at once and starts the next step; every change on the computer
is announced back. Nothing looks for work on a timer. Photos and results pass through and are not stored online, so the
computer must be on.

## Access

- Only the owner role. "View as" does not count.
- The computer makes its own key and never shows it. It is approved by typing a code on the website: the first 8
  characters of SHA-256(SHA-256(key)), upper case. The Worker keeps only the key's fingerprint.
- Pictures load with a one-hour ticket that can only read. Every change needs the owner's sign-in.
- Only the actions listed in `studiobridge.js` (`READ`, `WRITE`) travel. Account sign-ins, server addresses and the
  connection itself can only be changed on the computer. The computer checks the same list again.

## Files

`player-studio.js`, `player-studio-card.js` and `player-studio.css` are the studio's own page files, copied from the
studio program (`page.js`, `live-card.js`, `page.css` without its `@font-face` line). The studio program is kept outside
this repository. Change them there, then copy them here; its checks fail when the copies differ.
`player-studio-remote.js` exists only here: sign-in, pairing, and the connection.
