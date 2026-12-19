#!/usr/bin/env node
// Watch relay, pull side: started by MediaMTX when the first viewer arrives (relay/mediamtx.yml, runOnDemand) and stopped when the last one leaves.
// It asks yt-dlp for the club's Twitch playlist and hands it to ffmpeg, which copies the video and sound as they are (-c copy: no re-encoding, so
// the graphics card and CPU stay idle) into MediaMTX over local RTMP (RTSP refuses copied AAC that has no header yet; RTMP takes it).
// The channel comes from config.json (streams.twitch); RELAY_CHANNEL overrides it for a test.
// RELAY_FORMAT picks the quality yt-dlp asks for (default: 720p or lower when Twitch offers it, else the only one there is).
import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** The Twitch channel name from a config.json object (streams.twitch), or ''. */
export function channelFrom(cfg) { return /twitch\.tv\/(?:popout\/)?([A-Za-z0-9_]{3,25})/i.exec(cfg?.streams?.twitch ?? '')?.[1]?.toLowerCase() ?? ''; }
/** Only a plain Twitch login name is ever put in a command line. */
export function cleanChannel(s) { const c = String(s ?? '').toLowerCase(); return /^[a-z0-9_]{3,25}$/.test(c) ? c : ''; }
export const DEFAULT_FORMAT = 'best[height<=720]/best';
/** Where ffmpeg publishes: only ever MediaMTX on this PC. Anything else falls back to the default. */
export function target(arg) { return /^rtmp:\/\/127\.0\.0\.1:\d{2,5}\/[\w-]{1,40}$/.test(String(arg ?? '')) ? String(arg) : 'rtmp://127.0.0.1:1935/live'; }
/** ffmpeg arguments: read the playlist, copy both tracks untouched, publish to MediaMTX. */
export function ffmpegArgs(playlist, out) {
  return ['-hide_banner', '-loglevel', 'warning', '-i', playlist, '-map', '0:v:0', '-map', '0:a:0?', '-c', 'copy', '-bsf:a', 'aac_adtstoasc', '-f', 'flv', out];
}

function main() {
  const cfg = JSON.parse(fs.readFileSync(path.join(here, '..', 'config.json'), 'utf8'));
  const channel = cleanChannel(process.env.RELAY_CHANNEL) || channelFrom(cfg);
  if (!channel) { console.error('relay: no Twitch channel in config.json (streams.twitch)'); process.exit(2); }
  const out = target(process.argv[2]);
  const format = /^[\w\[\]<>=/+.*-]{1,60}$/.test(process.env.RELAY_FORMAT ?? '') ? process.env.RELAY_FORMAT : DEFAULT_FORMAT;
  execFile('yt-dlp', ['--no-warnings', '-g', '-f', format, `https://www.twitch.tv/${channel}`], { timeout: 25000 }, (err, stdout) => {
    const playlist = String(stdout ?? '').trim().split('\n')[0];
    if (err || !/^https:\/\//.test(playlist)) { console.error(`relay: ${channel} is not live (or Twitch gave no playlist)`); process.exit(1); }
    const ff = spawn('ffmpeg', ffmpegArgs(playlist, out), { stdio: ['ignore', 'inherit', 'inherit'] });
    const stop = () => ff.kill('SIGTERM');
    process.on('SIGTERM', stop); process.on('SIGINT', stop);
    ff.on('exit', (code) => process.exit(code ?? 0));
  });
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
