// The watch relay (relay/) and the Activity's use of it (next/stream/activity, LIBRARY/STREAM-WATCH.md): the stream is copied, never re-encoded;
// nothing listens beyond this PC; the page plays the relay through Discord's mapping and keeps the preview image as the fallback.
import fs from 'node:fs';
import { t, done } from './lib.mjs';
import { channelFrom, cleanChannel, ffmpegArgs, target, DEFAULT_FORMAT } from '../relay/pull.mjs';

const ROOT = new URL('../', import.meta.url).pathname;
const read = (f) => fs.readFileSync(ROOT + f, 'utf8');
const yml = read('relay/mediamtx.yml'), pull = read('relay/pull.mjs'), act = read('next/stream/activity/activity.js'), ov = read('next/stream/overlay/overlay.js'), build = read('phoenix/build.mjs');

const args = ffmpegArgs('https://x.example/a.m3u8', target());
t('the relay copies video and sound as they are (no re-encoding, no encoder named)', args.join(' ').includes('-c copy') && !/libx264|nvenc|vaapi|qsv|-vf|-crf|-b:v/.test(pull));
t('ffmpeg only ever publishes to MediaMTX on this PC', target() === 'rtmp://127.0.0.1:1935/live' && target('rtmp://203.0.113.5:1935/live') === target() && target('rtmp://127.0.0.1:1935/live;rm') === target() && args.at(-1) === target());
t('the channel comes from config.json (streams.twitch), never from the relay code', channelFrom(JSON.parse(read('config.json'))).length >= 3 && channelFrom({}) === '' && !/phoenixfire/i.test(pull + yml + read('relay/start.sh') + read('relay/install.sh')));
t('a test channel override accepts a plain Twitch name only', cleanChannel('Some_Name1') === 'some_name1' && cleanChannel('a b; rm -rf') === '' && cleanChannel('') === '');
t('the default quality prefers 720p or lower and falls back to what Twitch offers', /height<=720/.test(DEFAULT_FORMAT) && DEFAULT_FORMAT.endsWith('/best'));
const addr = [...yml.matchAll(/^(\w+Address):\s*(\S+)/gm)];
t('every MediaMTX listener is bound to 127.0.0.1 (nothing is open to the network or the internet)', addr.length >= 2 && addr.every((m) => m[2].startsWith('127.0.0.1:')));
t('only RTMP in and HLS out are on; the other servers are off', ['rtsp', 'webrtc', 'srt', 'moq', 'api', 'metrics', 'pprof', 'playback'].every((k) => new RegExp(`^${k}: false$`, 'm').test(yml)) && /^rtmp: true$/m.test(yml) && /^hls: true$/m.test(yml));
t('the pull runs only while somebody watches (on demand) and there is one path', /runOnDemand: node \.\/pull\.mjs rtmp:\/\/127\.0\.0\.1:1935\/live/.test(yml) && /runOnDemandCloseAfter: 30s/.test(yml) && (yml.match(/^  \w+:$/gm) || []).length === 1);
t('the installer pins a MediaMTX version and checks the download against the release checksums', /VER="\$\{MEDIAMTX_VERSION:-v\d+\.\d+\.\d+\}"/.test(read('relay/install.sh')) && /sha256sum -c/.test(read('relay/install.sh')));
t('the MediaMTX binary is not committed', /^bin\/$/m.test(read('relay/.gitignore')));
t('no tunnel is started by the relay scripts (opening it to the internet is an owner step)', !/cloudflared|tailscale|funnel|ngrok/i.test(pull + yml + read('relay/start.sh') + read('relay/install.sh')));
t('relay files name no other club', !/norex|c8352c/i.test(pull + yml));

t('inside Discord the page plays the relay through the mapping /.proxy/relay, asked in the redirect-free way', /'\/\.proxy\/relay\/'/.test(act) && /index\.m3u8\?cookieCheck=1/.test(act));
t('the preview image stays as the fallback and shows while the relay starts', /function showShot/.test(act) && /showShot\(\); tryRelay\(\); overlay\(\);/.test(act) && /stopRelay/.test(act));
t('video starts silent with a Sound button (browsers block sound without a tap)', /video\.muted = true/.test(act) && /id="sound"/.test(read('next/stream/activity/index.html')));
t('the player library is served from the Activity folder (Discord allows scripts from there only)', /<script src="vendor-hls\.light\.min\.js">/.test(read('next/stream/activity/index.html')) && fs.statSync(ROOT + 'next/stream/activity/vendor-hls.light.min.js').size > 100000 && !/<script[^>]+src="https?:/.test(read('next/stream/activity/index.html')));
t('the alert layer is the overlay page from the Activity folder, alerts and goals only (clips need a Twitch frame Discord blocks)', /layer\.src = 'overlay\/\?widget=alerts,goals&channel='/.test(act));
t('inside Discord the overlay reads chat and the club feed through mappings, not straight from Twitch', /IN_DISCORD \? 'wss:\/\/' \+ location\.host \+ '\/\.proxy\/chat'/.test(ov) && /'\/\.proxy\/feed' \+ u\.pathname/.test(ov));
t('the build copies the overlay page into the Activity folder and writes relay and overlay settings from config.json', /activity\/overlay/.test(build) && /relay: st\.relay !== false/.test(build) && /streams\.overlay/.test(build));
const out = ROOT + 'site/phoenix/activity/';
if (fs.existsSync(out + 'overlay/overlay.js')) {
  t('built: the Activity carries the overlay page, the Phoenix brand and the player library', ['index.html', 'overlay.css', 'overlay.js', 'overlay-core.js', 'overlay-brand.js'].every((f) => fs.existsSync(out + 'overlay/' + f)) && /PHOENIX FIRE/.test(fs.readFileSync(out + 'overlay/overlay-brand.js', 'utf8')) && fs.existsSync(out + 'vendor-hls.light.min.js'));
  t('built: nothing in the Activity names another club', ['activity.js', 'overlay/overlay.js', 'overlay/overlay-brand.js', 'activity-config.js'].every((f) => !/norex|c8352c/i.test(fs.readFileSync(out + f, 'utf8'))));
}
done();
