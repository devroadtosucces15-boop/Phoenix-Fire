// PHOENIX FIRE Discord bot – runs on Cloudflare Workers (free, always on, no PC needed).
// Discord sends slash-command "interactions" here over HTTPS; we answer from the site's JSON API.
//
// It also runs a timer (see wrangler.toml) that asks GitHub to run the site update every
// 10 minutes, because GitHub's own schedule is often delayed.
//
// Env (set by .github/workflows/bot.yml):
//   GH_DISPATCH_TOKEN  – GitHub token allowed to run this repo's Actions (secret)
//   DISCORD_BOT_TOKEN  – bot token: DMs (P7.1), Verified role sync (P2.5), Club Intelligence server reads (secret)
//   DISCORD_PUBLIC_KEY, SITE_URL, GITHUB_REPO – public values in wrangler.toml
//
// Several Discord apps (core / stats / tools / fun, bot/apps.js) share this Worker. Each sends its interactions to
// POST /interactions/<app>, checked against that app's own public key; '/' stays the core app. The handlers then see
// that app's DISCORD_APP_ID / DISCORD_BOT_TOKEN (appEnv), so follow-ups and DMs come from the app that was used.
// Full list of names: bot/README.md.

import { APP_LABEL, answeringApp, appCreds, appEnv, appConfigured, appFromPath, servedBy, movedNote } from './apps.js';
import { useIconApp } from './icons.js';
import { getCommandSettings, commandBlocked, shapeReply } from './botcommands.js';
import { orgName } from './orgconfig.js';
import { handleMembers } from './members.js';
import { updateLive } from './live.js';
import { memberLiveCron } from './memberlive.js';
import { remindersCron } from './reminders.js';
import { notifyCron } from './notify.js';
import { eventReminders, CHECKIN_RE, refreshActiveEventPosts } from './events.js';
import { closeDue } from './awards.js';
import { hotwDue } from './hotw.js';
import { scoreDue } from './predict.js';
import { eventButton, checkinButton, playButton, memberCommand, memberOf, MEMBER_COMMANDS } from './botcmds.js';
import { lfgCommand, lfgButton, lfgTick, LFG_ID } from './lfg.js';
import { queueCommand, queueInteraction, queueTick, RQ_ID } from './rushqueue.js';
import { disabledOutputs, controlOf, decide, componentKey } from './controls.js';
import { outputChoices } from './controlcenter.js';
import { purposeChoices } from './orgconsts.js';
import { unalias } from './merged.js';
import { boardCommand, seasonCardCommand, seasonCardButton, SEASON_BUTTON } from './rushscan.js';
import { prefPosSelect, PREF_ID } from './prefpos.js';
import { panelInteraction, PANEL_ID } from './panel.js';
import { insightsCron, insightsNow, reportMessages } from './insights.js';
import { matchComponents, matchInteraction } from './matchcard.js';
import { ROLE_HELP, syncAll } from './discordroles.js';
import { can, discordRole, flagOn, loadFlagOverrides, withFlagOverrides } from './roles.js';
import { withOrgEnv } from './orgconfig.js';
import { mediaCron, serveMedia } from './media.js';
import { serveStrip } from './mdkit.js';
import { once } from './once.js'; // the 10-minute timer's one-time jobs (hostTelemetrySync); missing since #81, which crashed every tick
import { exportContent } from './exportcontent.js';
import { checkUptime } from './monitor.js';
import { runSpike, spikeReport } from './aispike.js';
import { checkProfanity, cleanBonus, setupAutoMod } from './profanity.js';
import { checkHype } from './hype.js';
import { checkVoiceRecap } from './voicerecap.js';
import { askAnswer, buildAskContext } from './ask.js';
import { WIKI_COMMANDS, WIKI_ID, wikiCommand, wikiButton, bookOn, helpBook } from './wikibook.js';
import { MASCOT_COMMANDS, mascotCommand, mascotDaily } from './mascot.js';
import { HIGHLIGHT_COMMANDS, highlightCommand } from './highlight.js';
import { TESTVIEW_COMMANDS, TESTVIEW_ID, testviewCommand, testviewButton, testviewChoices } from './testview.js';
import { ARCADE_COMMANDS, ARCADE_ID, arcadeCommand, arcadeButton } from './arcade.js';
import { EMOJI_COMMANDS, EMOJI_ID, emojiCommand, emojiButton } from './emoji.js';
import { GIF_COMMANDS, GIF_FLAG, gifCommand, gifTick } from './gif.js';
import { BIRTHDAY_COMMANDS, birthdayCommand } from './birthday.js';
import { weeklyDigest } from './points.js';
import { pollChannels, settle as settleEngagement, recordCommand, tracking as engagementOn } from './engagement.js';
import { ABSENCE_COMMANDS, ABSENCE_ID, absenceCommand, absenceButton, absenceTick } from './absence.js';
import { INTEL_COMMANDS, INTEL_ID, intelCron, counselorCommand, counselorButton } from './serverintel.js';
import { NAV_COMMANDS, NAV_ID, navCommand, navButton, navCron } from './navigator.js';
import { PIN_COMMANDS, PIN_BUTTON, pinCommand, pinButton, pinTick } from './pins.js';
import { quoteOn, imagesReady, quoteModel, drawQuote, spendQuote, quoteMessage } from './quotecard.js';
import { translateText, enhanceText, translationMessage, enhanceMessage, languageOf, setLanguage, LANG_NAME, TRANSLATE_COMMANDS } from './translate.js';
import { cardOpen, cardInteraction, CARD_ID } from './cardpanel.js';
import { postEmbed } from './docs.js';
import { refreshStatInsights, handleStatInsightJob, statInsightWeekly, discordInsightEmbed, discordH2hEmbed } from './statinsights.js';
import { handleHubWaveJob } from './hub.js';
import { burnerCommand, burnerPick } from './burners.js';
import { generateCards } from './cardstudio.js';
import { message, notice, header, cards, facts, text, sep, side, thumb, label, footer, buttons, cardUrl, privateNote, resultAccent, RESULT_ICON, tagBlock, withBanner, withNotice, bannerUrl } from './ui.js';
import { BANNER_SPEC, bannerForCommand, bannerForComponent } from './banners.js';
import { it } from './icons.js';
import { playerFaces } from './faces.js';
import { zoneChoices, formationChoices } from './host.js';
import { HOST_FLOW_RE, hostFlowInteraction } from './hostflow.js';
import { HELP_COMMANDS, HELP_BUTTON, helpCommand, helpButton } from './help.js';
import { STREAM_COMMANDS, streamCommand, streamAlertsCron } from './streamalerts.js';
import { STREAMWATCH_COMMANDS, watchCommand as watchLiveCommand } from './streamwatch.js';
import { WATCH_COMMANDS, WATCH_BUTTON, watchCommand, watchButton, watchlistCron } from './watchlist.js';
import { DISCOVERY_COMMANDS, DISCOVERY_BUTTON, discoveryCommand, discoveryButton } from './discoveries.js';
import { FUN_COMMANDS, FUN_BUTTON, funCommand, funButton, birthdayCheck } from './fun.js';
import { SERVER_COMMANDS, SERVER_BUTTON, serverCommand, serverButton, memberWatch, sendDueReminders, tagChoices } from './servertools.js';
import { once } from './once.js';


export default {
  async scheduled(event, env, ctx) {
    const base = await withOrgEnv(env); // Discord server + role IDs from the Organization config
    env = appEnv(base, 'core'); // cron posts come from core …
    const off = await disabledOutputs(env, 'job:'); // the Control Center's job switches (bot/controls.js), read on every run: no deploy
    // One broken job must never stop the ones after it (or the site update at the end): a missing import once did exactly that, silently, for days.
    const job = (name, make) => {
      if (off.has(`job:${name}`)) return;
      try { ctx.waitUntil(make()); } catch (e) { console.error(`job ${name} crashed`, e.message); }
    };
    useIconApp('core');
    // … except fun posts (birthdays), which go through the fun app when it has a token, so their buttons come back to fun.
    const funEnv = appConfigured(base, 'fun') && appCreds(base, 'fun').token ? appEnv(base, 'fun') : env;
    if (event?.cron === '* * * * *') { // the 1-minute timer sends /remind reminders and runs the Rush queue tick – everything else stays on the 10-minute one
      job('sendDueReminders', () => sendDueReminders(env).catch((e) => console.log('reminders failed', e.message)));
      if (flagOn(env, { role: 'owner' }, 'pins')) job('pinTick', () => pinTick(env).catch((e) => console.log('pin tick failed', e.message))); // PF-024 Item 11: keep pinned posts the newest message
      if (flagOn(env, { role: 'owner' }, 'rushLfg')) job('lfgTick', () => lfgTick(env).catch((e) => console.log('rush lfg tick failed', e.message))); // MB5 + PF-027: ended calls close, the poster gets one "still here?" DM, open calls stay the newest message
      job('queueTick', () => queueTick(env).catch((e) => console.log('rush queue tick failed', e.message))); // MB6 idle timers + keep the board the newest message
      job('gifTick', () => gifTick(env).catch((e) => console.log('gif tick failed', e.message))); // PF-024 Item 21: fail a conversion that never answered (error reply, input deleted)
      return;
    }
    if (flagOn(env, { role: 'owner' }, 'absence')) job('absenceTick', () => absenceTick(env).catch((e) => console.log('absence tick failed', e.message))); // PF-024 Item 17: edit the cards of ended absence notices
    if (flagOn(env, { role: 'owner' }, 'mascot')) job('mascotDaily', () => mascotDaily(env, postEmbed).catch((e) => console.log('mascot daily failed', e.message))); // PF-024 Item 15: one motivational quote a day that never repeats (purpose mascot_posts)
    if (flagOn(env, { role: 'owner' }, 'serverIntel')) job('intelSample', () => intelCron(env).catch((e) => console.log('server intelligence failed', e.message))); // PF-024 Item 14: weekly public-channel sample, numbers only (kill switch: flag serverIntel)
    if (flagOn(env, { role: 'owner' }, 'navigator')) job('navScan', () => navCron(env).catch((e) => console.log('navigator scan failed', e.message))); // PF-024 Item 12: rescan the server about hourly, keep what changed
    if (engagementOn(env)) { // PF-024 Item 24b: community activity counts (numbers only, no text): read a few public channels, then pay the finished days
      job('engagementPoll', () => pollChannels(env).catch((e) => console.log('engagement poll failed', e.message)));
      job('engagementSettle', () => settleEngagement(env).catch((e) => console.log('engagement settle failed', e.message)));
    }
    if (flagOn(env, { role: 'owner' }, 'pointsEconomy')) job('pointsWeekly', () => weeklyDigest(env).catch((e) => console.log('weekly points digest failed', e.message))); // PF-024 Item 24: one balance DM per member each Monday (the DM kind `points` is switched in the DM matrix)
    job('updateLive', () => updateLive(env).catch((e) => console.log('live check failed', e.message))); // P1.3 live banner
    job('checkUptime', () => checkUptime(env).catch((e) => console.log('uptime monitor failed', e.message))); // P11.2 24/7 monitor
    job('checkProfanity', () => checkProfanity(env).then(() => cleanBonus(env)).catch((e) => console.log('profanity check failed', e.message))); // P11.4
    job('hostTelemetrySync', () => once(env, 'host-pro-telemetry-v11-matchday-look').then((go) => go ? refreshActiveEventPosts(env) : null).catch((e) => console.log('host sync failed', e.message)));
    job('eventReminders', () => eventReminders(env).then(() => closeDue(env)).then(() => hotwDue(env)).then(() => scoreDue(env)).then(() => notifyCron(env)).catch((e) => console.log('notify cron failed', e.message))); // P3.3 event reminders, P4.1 awards, P6.2 highlight of the week, P3.8 predictions, then P7.1 DMs + reminders
    job('mediaCron', () => mediaCron(env).catch((e) => console.log('media guard failed', e.message))); // P6.1b R2 storage guard (hourly)
    const site = (env.SITE_URL || '').replace(/\/?$/, '/');
    job('checkHype', () => checkHype(env, (file) => load(site, file, ctx)).catch((e) => console.log('hype poster failed', e.message))); // P11.6/P11.7 auto hype poster
    job('checkVoiceRecap', () => checkVoiceRecap(env, (file) => load(site, file, ctx)).catch((e) => console.log('voice recap failed', e.message))); // P11.13 voice clip → quote card
    if (flagOn(env, { role: 'owner' }, 'insights')) job('insightsCron', () => insightsCron(env, (file) => load(site, file, ctx)).catch((e) => console.log('insights cron failed', e.message))); // weekly Club Intelligence DM
    if (flagOn(env, { role: 'owner' }, 'statInsights')) {
      const loadSite = (file) => load(site, file, ctx);
      job('refreshStatInsights', () => refreshStatInsights(env, loadSite).then(() => statInsightWeekly(env, postEmbed)).catch((e) => console.log('stat insights cron failed', e.message))); // BE9
    }
    if (flagOn(env, { role: 'owner' }, 'reminders')) job('remindersCron', () => remindersCron(env, (file) => load(site, file, ctx)).catch((e) => console.log('reminders failed', e.message))); // E3 gentle nudges
    if (flagOn(env, { role: 'owner' }, 'memberLive')) job('memberLiveCron', () => memberLiveCron(env).catch((e) => console.log('member live check failed', e.message))); // 🔴 members' own streams
    job('streamAlertsCron', () => streamAlertsCron(env).catch((e) => console.log('stream alerts failed', e.message))); // /streamalerts sources (flag streamAlerts checked inside)
    if (flagOn(env, { role: 'owner' }, 'watchlist')) job('watchlistCron', () => watchlistCron(env).catch((e) => console.log('watch list cron failed', e.message))); // creators' new videos, about hourly
    if (flagOn(env, { role: 'owner' }, 'fun') || flagOn(env, { role: 'owner' }, 'birthday')) job('birthdayCheck', () => birthdayCheck(funEnv, postEmbed).catch((e) => console.log('birthday check failed', e.message))); // 🎂 one post a day
    if (flagOn(env, { role: 'owner' }, 'serverTools')) job('memberWatch', () => memberWatch(env).catch((e) => console.log('member watch failed', e.message))); // leave/join alerts + welcome posts
    if (flagOn(env, { role: 'owner' }, 'cardStudio')) job('generateCards', () => generateCards(env).catch((e) => console.log('card generation failed', e.message))); // Card Studio – approved requests → AI cards (retries included)
    if (off.has('job:siteUpdate') || !env.GH_DISPATCH_TOKEN || !env.GITHUB_REPO) return;
    const res = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/actions/workflows/update.yml/dispatches`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.GH_DISPATCH_TOKEN}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'phoenix-bot',
      },
      body: JSON.stringify({ ref: 'main' }),
    });
    if (!res.ok) console.log('GitHub dispatch failed', res.status, await res.text());
  },

  async fetch(request, env, ctx) {
    const path = new URL(request.url).pathname;
    if (path.startsWith('/crest/')) return crestProxy(path, ctx);
    if (path.startsWith('/media/')) return serveMedia(request, env, path.slice(7)); // P6.1b feed photos/clips (R2)
    if (path === '/strip.png') return serveStrip(request, ctx); // matchday header / separator / footer strips (bot/mdkit.js)
    env = appEnv(await withOrgEnv(env), 'core'); // Discord server + role IDs from the Organization config; login + API use core
    if (path.startsWith('/auth/') || path.startsWith('/api/')) {
      const site = (env.SITE_URL || '').replace(/\/?$/, '/');
      return handleMembers(request, env, ctx, (file) => load(site, file, ctx));
    }
    if (request.method === 'GET') return new Response(`${orgName(env)} bot is running ⚽`);
    if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });

    // Which Discord app this is for: /interactions/<app>; any other path is the original single-app endpoint (core).
    const app = path.startsWith('/interactions/') ? appFromPath(path) : 'core';
    if (!app || (app !== 'core' && !appConfigured(env, app))) return new Response('Unknown app', { status: 404 });
    env = appEnv(env, app);
    useIconApp(app); // this app's own emoji set (bot/icons.js)
    const body = await request.text();
    if (!(await verify(request, body, env.DISCORD_PUBLIC_KEY))) return new Response('Bad signature', { status: 401 });
    const i = JSON.parse(body);
    const json = (obj) => jsonBanner(obj, i, env); // every reply that carries no picture of its own gets its family banner (bot/banners.js)

    if (i.type === 1) return json({ type: 1 }); // PING
    // Commands answer only on the app that is their home right now (bot/apps.js homeOf: a moved command stays on its old app until the new one is configured). Buttons and menus are not
    // filtered: they arrive on whichever app posted the message, and every app runs the same norex:* handlers.
    if ((i.type === 2 || i.type === 4) && !servedBy(env, app).has(i.data?.name)) {
      if (i.type === 4) return json({ type: 8, data: { choices: [] } });
      const moved = movedNote(env, app, i.data?.name); // transition window: the old app only points to the new one
      if (moved) return json(privateNote(moved));
      const home = answeringApp(env, i.data?.name);
      return json(privateNote(`/${i.data?.name} is not on this bot${home !== app ? ` – use it from ${APP_LABEL[home]}` : ''}.`));
    }
    env = withFlagOverrides(env, await loadFlagOverrides(env)); // the Boardroom's live flag switches apply to Discord too (they used to reach website requests only)
    const site = (env.SITE_URL || '').replace(/\/?$/, '/');
    if (i.type === 4 && i.data?.name === 'setup' && flatOptions(i.data.options).find((o) => o.focused)?.name === 'purpose') return json({ type: 8, data: { choices: purposeChoices(flatOptions(i.data.options).find((o) => o.focused)?.value) } });
    if (i.type === 4 && i.data?.name === 'setup' && flatOptions(i.data.options).find((o) => o.focused)?.name === 'output') return json({ type: 8, data: { choices: outputChoices(flatOptions(i.data.options).find((o) => o.focused)?.value) } });
    if (i.type === 4 && i.data?.name === 'testview') return json({ type: 8, data: { choices: testviewChoices(i) } }); // PF-024 Item 25: the output and variant pickers
    if (i.type === 4 && i.data?.name === 'host') {
      const foc = flatOptions(i.data.options).find((o) => o.focused);
      return json({ type: 8, data: { choices: foc?.name === 'formation' ? formationChoices(foc.value) : zoneChoices(foc?.value) } });
    }
    if (i.type === 4 && /^tags?$/.test(i.data?.name) && env.DB) return json({ type: 8, data: { choices: await tagChoices(env, flatOptions(i.data.options).find((o) => o.focused)?.value).catch(() => []) } });
    if (i.type === 4) return json({ type: 8, data: { choices: await autocomplete(i, site, ctx) } });
    const who = discordUser(env, i);
    const cmdName = i.type === 2 ? i.data?.name : null;
    if (cmdName && who?.u && env.DB) ctx.waitUntil(recordCommand(env, who.u)); // PF-024 Item 24b: one count for today, no command name kept
    const cmdSettings = cmdName ? await getCommandSettings(env) : null;
    if (cmdName) { // the owner's per-command rules (Boardroom → Bot commands)
      const msg = await commandBlocked(env, cmdName, who, i.channel_id, cmdSettings, { roleIds: i.member?.roles ?? [] });
      if (msg) return json(privateNote(msg));
    }
    if ((i.type === 3 || i.type === 5) && who.role !== 'owner') { // the Control Center's switch and audience for a button, menu or form (owners are never locked out)
      const d = decide(await controlOf(env, componentKey(i.data?.custom_id ?? '')), { userId: who.u, roleIds: i.member?.roles ?? [], level: who.role, channelId: i.channel_id });
      if (!d.ok) return json(privateNote(d.why === 'off' ? 'That button is switched off right now.' : 'That button is not available to you here.'));
    }
    if (i.type === 2 && i.data) i.data = unalias(i.data); // merged commands (bot/merged.js) → the shape their handlers know
    const respond = async () => {
    if (i.type === 3 && /^norex:box:/.test(i.data?.custom_id ?? '')) { // "Box score" under /last and the result posts: the drawn table, privately
      const id = String(i.data.custom_id).split(':')[2];
      const [club, deck] = await Promise.all([load(site, 'club', ctx), load(site, 'cards', ctx).catch(() => null)]);
      const m = club.matches.find((x) => String(x.id) === id), card = cardUrl(deck, 'match', id, 'box');
      if (!m || !card) return json({ type: 4, data: notice('No box score for that match', 'It is drawn a few minutes after the final whistle, and only recent matches keep one.') });
      return json({ type: 4, data: message({ ephemeral: true, accent: resultAccent(m.res), blocks: [
        header({ eyebrow: `${club.name} · Box score`, title: `${club.name} ${m.gf}–${m.ga} ${m.opp}`, sub: `<t:${m.ts}:f>` }),
        cards({ url: card, alt: 'Every player: rating, goals, assists, passes, tackles and shots' }),
        buttons([{ label: 'Match report', url: m.url }]),
      ] }) });
    }
    if (i.type === 3 && /^norex:mme?:/.test(i.data?.custom_id ?? '')) { // P7.2 "Show my match" menu + "My match" button
      try {
        return json(await matchInteraction(i, site, {
          load: (f) => load(site, f, ctx),
          claimOf: (uid) => (env.DB ? env.DB.prepare("SELECT player FROM claims WHERE user_id = ? AND status = 'approved'").bind(uid).first('player') : null),
          allowed: () => flagOn(env, who, 'discordMatch'),
        }));
      } catch (e) {
        return json(privateNote(`⚠️ ${e.message}`));
      }
    }
    if ((i.type === 2 && i.data.name === 'panel') || ((i.type === 3 || i.type === 5) && PANEL_ID.test(i.data?.custom_id ?? ''))) { // the manager panel
      if (!env.DB) return json({ type: 4, data: notice('The member database isn’t connected') });
      return json(await panelInteraction(i, env, await memberOf(i, who, env), site, (f) => load(site, f, ctx)));
    }
    if (i.type === 2 && HELP_COMMANDS[i.data.name]) return json(bookOn(env, who) ? await helpBook(i.data.name, i, env, who) : helpCommand(i.data.name, env)); // the wiki book (bot/wikibook.js) once its flag is on // /corehelp … /rushhelp: private, button-driven menus (bot/help.js)
    if (i.type === 3 && HELP_BUTTON.test(i.data?.custom_id ?? '')) return json(helpButton(i, env));
    if (i.type === 2 && STREAM_COMMANDS.has(i.data.name)) return json(await streamCommand(i, env, ctx, who)); // /streamalerts (owner)
    if (i.type === 2 && STREAMWATCH_COMMANDS.has(i.data.name)) return json(await watchLiveCommand(i, env, who)); // /watchlive: the stream as an Activity (members and above)
    if (i.type === 2 && WATCH_COMMANDS.has(i.data.name)) return json(await watchCommand(i, env, ctx, who)); // /watch /watchlist
    if (i.type === 3 && WATCH_BUTTON.test(i.data?.custom_id ?? '')) return json(await watchButton(i, env, who)); // 👍 Useful
    if (i.type === 2 && DISCOVERY_COMMANDS.has(i.data.name)) return json(await discoveryCommand(i, env, ctx, who)); // /share /discoveries
    if (i.type === 3 && DISCOVERY_BUTTON.test(i.data?.custom_id ?? '')) return json(await discoveryButton(i, env, who)); // approve / reject / useful
    if (i.type === 2 && FUN_COMMANDS.has(i.data.name)) return json(await funCommand(i, env, ctx, who)); // /jail /wheel
    if (i.type === 3 && FUN_BUTTON.test(i.data?.custom_id ?? '')) return json(await funButton(i, env, who, ctx)); // bail, rap sheet, spin again
    if (i.type === 2 && SERVER_COMMANDS.has(i.data.name)) return json(await serverCommand(i, env, ctx, who)); // /setup /purge /tag /tags /remind /reminders
    if (i.type === 3 && SERVER_BUTTON.test(i.data?.custom_id ?? '')) return json(await serverButton(i, env, who)); // ping-role panel, reminder cancel
    if (i.type === 2 && i.data.name === 'syncroles') return syncRolesCommand(i, env, ctx, site, who);
    if (i.type === 2 && i.data.name === 'exportcontent') return exportContentCommand(i, env, ctx, who);
    if (i.type === 2 && i.data.name === 'aispike') return aiSpikeCommand(i, env, ctx, who);
    if (i.type === 2 && i.data.name === 'profanitysetup') return profanitySetupCommand(i, env, ctx, who);
    if (i.type === 2 && i.data.name === 'avatarcard') { // the private Card Studio panel (bot/cardpanel.js)
      const optId = flatOptions(i.data.options).find((o) => o.name === 'image')?.value;
      return json(await cardOpen(i, env, await memberOf(i, who, env), optId ? i.data.resolved?.attachments?.[optId] : undefined));
    }
    if ((i.type === 3 || i.type === 5) && CARD_ID.test(i.data?.custom_id ?? '')) return json(await cardInteraction(i, env, await memberOf(i, who, env), (f) => load(site, f, ctx)));
    if (i.type === 2 && WIKI_COMMANDS.has(i.data.name)) return json(await wikiCommand(i, env, who)); // /wiki: the Phoenix book (bot/wikibook.js)
    if (i.type === 3 && WIKI_ID.test(i.data?.custom_id ?? '')) return json(await wikiButton(i, env, who)); // its pages, jump list and setup helper
    if (i.type === 2 && MASCOT_COMMANDS.has(i.data.name)) return json(await mascotCommand(i, env, who)); // /mascot quote | ask | roast | mute (bot/mascot.js)
    if (i.type === 2 && BIRTHDAY_COMMANDS.has(i.data.name)) return json(await birthdayCommand(i, env, who)); // /birthday set | visible | show | clear (bot/birthday.js)
    if (i.type === 2 && TESTVIEW_COMMANDS.has(i.data.name)) return json(await testviewCommand(i, env, who)); // /testview: a fake private render of any output (bot/testview.js)
    if (i.type === 3 && TESTVIEW_ID.test(i.data?.custom_id ?? '')) return json(await testviewButton(i, env, who)); // every control in a render is switched off; this only answers if one slips through
    if (i.type === 2 && ARCADE_COMMANDS.has(i.data.name)) return json(await arcadeCommand(i, env, who)); // /arcade play | top | me (bot/arcade.js)
    if (i.type === 3 && ARCADE_ID.test(i.data?.custom_id ?? '')) return json(await arcadeButton(i, env, who)); // accept, decline, moves and resign on a game message
    if (i.type === 2 && EMOJI_COMMANDS.has(i.data.name)) return json(await emojiCommand(i, env, who, ctx)); // /emoji suggest | mine | delete | review (bot/emoji.js)
    if (i.type === 3 && EMOJI_ID.test(i.data?.custom_id ?? '')) return json(await emojiButton(i, env, who)); // the managers' Approve and Reject buttons
    if (i.type === 2 && HIGHLIGHT_COMMANDS.has(i.data.name)) return json(await highlightCommand(i, env, who, ctx)); // /highlight upload | mine | delete | list (bot/highlight.js)
    if (i.type === 2 && GIF_COMMANDS.has(i.data.name)) return json(await gifCommand(i, env, who, ctx)); // /gif make | mine | delete | list: the video becomes a GIF in a GitHub Actions job (bot/gif.js)
    if (i.type === 2 && ABSENCE_COMMANDS.has(i.data.name)) return json(await absenceCommand(i, env, who)); // /absence notice | mine | cancel | list (bot/absence.js)
    if (i.type === 3 && ABSENCE_ID.test(i.data?.custom_id ?? '')) return json(await absenceButton(i, env, who)); // the managers' Acknowledge button
    if (i.type === 2 && INTEL_COMMANDS.has(i.data.name)) return json(await counselorCommand(i, env, who)); // /counselor (bot/serverintel.js)
    if (i.type === 3 && INTEL_ID.test(i.data?.custom_id ?? '')) return json(await counselorButton(i, env, who)); // its Tendencies / Flags buttons
    if (i.type === 2 && NAV_COMMANDS.has(i.data.name)) return json(await navCommand(i, env, who)); // /navigator (bot/navigator.js)
    if (i.type === 3 && NAV_ID.test(i.data?.custom_id ?? '')) return json(await navButton(i, env, who)); // its section menu, Q&A and staff buttons
    if (i.type === 2 && PIN_COMMANDS.has(i.data.name)) return json(await pinCommand(i, env, who)); // Pin to bottom (context menu) /unpin (bot/pins.js)
    if (i.type === 3 && PIN_BUTTON.test(i.data?.custom_id ?? '')) return json(await pinButton(i, env, who)); // the Unpin button on a pinned post
    if (i.type === 2 && i.data.name === 'Quote card') return quoteCardCommand(i, env, ctx, who); // message context menu → share picture (bot/quotecard.js)
    if (i.type === 2 && TRANSLATE_COMMANDS.has(i.data.name)) return translatorCommand(i, env, ctx, who); // Translate message (context menu) /translate /enhance /language
    if (i.type === 2 && i.data.name === 'ask') return askCommand(i, env, ctx, site, who);
    if (i.type === 2 && i.data.name === 'insight') return insightCommand(i, env, ctx, site, who); // BE9
    if (i.type === 2 && i.data.name === 'burner') return burnerCommand(i, env, ctx, who, site, (f) => load(site, f, ctx)); // burner-club tracker
    if (i.type === 3 && /^norex:bn:/.test(i.data?.custom_id ?? '')) return burnerPick(i, env, ctx, who, (f) => load(site, f, ctx)); // …its pickers
    if (i.type === 3 && PREF_ID.test(i.data?.custom_id ?? '')) { // MB2: preferred position select under an answer
      try { return json(await prefPosSelect(i, env, await memberOf(i, who, env))); } catch (e) { return json(privateNote(`⚠️ ${e.message}`)); }
    }
    if (i.type === 3 && SEASON_BUTTON.test(i.data?.custom_id ?? '')) { try { return json(await seasonCardButton(i, env, ctx, who)); } catch (e) { return json(privateNote(`⚠️ ${e.message}`)); } } // Save / Discard under a season card reading
    if (i.type === 2 && i.data.name === 'seasoncard') { // members: end-of-season Rush stats screenshot
      try {
        return json(await seasonCardCommand(i, env, ctx, who, {
          defer: () => DEFER_PANEL(true),
          edit: (m) => fetch(`https://discord.com/api/v10/webhooks/${env.DISCORD_APP_ID}/${i.token}/messages/@original`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(panelEdit(m)) }).then((r) => { if (!r.ok) return r.text().then((t) => console.log('seasoncard reply rejected', r.status, t.slice(0, 200))); }).catch((e) => console.log('seasoncard reply failed', e.message)),
        }));
      } catch (e) { return json(privateNote(`⚠️ ${e.message}`)); }
    }
    if (i.type === 2 && i.data.name === 'board') { // Rush leaderboard photos (managers)
      try {
        return json(await boardCommand(i, env, ctx, who, {
          defer: () => DEFER_PANEL(true),
          edit: (m) => fetch(`https://discord.com/api/v10/webhooks/${env.DISCORD_APP_ID}/${i.token}/messages/@original`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(panelEdit(m)) }).then((r) => { if (!r.ok) return r.text().then((t) => console.log('board reply rejected', r.status, t.slice(0, 200))); }).catch((e) => console.log('board reply failed', e.message)),
        }));
      } catch (e) { return json(privateNote(`⚠️ ${e.message}`)); }
    }
    if (i.type === 2 && i.data.name === 'lfg') { // MB5: Rush LFG
      try {
        const sub = i.data.options?.[0];
        return json(await lfgCommand(i, env, await memberOf(i, who, env), who, sub?.name, Object.fromEntries((sub?.options ?? []).map((o) => [o.name, o.value])), Date.now(), ctx));
      } catch (e) { return json(privateNote(`⚠️ ${e.message}`)); }
    }
    if (i.type === 2 && i.data.name === 'queue') { // MB6: Rush queue manager
      try {
        const sub = i.data.options?.[0];
        return json(await queueCommand(i, env, ctx, await memberOf(i, who, env), who, sub?.name, Object.fromEntries((sub?.options ?? []).map((o) => [o.name, o.value]))));
      } catch (e) { return json(privateNote(`⚠️ ${e.message}`)); }
    }
    if ((i.type === 3 || i.type === 5) && RQ_ID.test(i.data?.custom_id ?? '')) { // the board's buttons, crew select and report form
      try { return json(await queueInteraction(i, env, await memberOf(i, who, env), who, ctx)); } catch (e) { return json(privateNote(`⚠️ ${e.message}`)); }
    }
    if (i.type === 3 && LFG_ID.test(i.data?.custom_id ?? '')) {
      try { return json(await lfgButton(i, env, await memberOf(i, who, env), who, Date.now(), ctx)); } catch (e) { return json(privateNote(`⚠️ ${e.message}`)); }
    }
    if ((i.type === 3 || i.type === 5) && HOST_FLOW_RE.test(i.data?.custom_id ?? '')) { // type 5 = the Edit Event form // 4-Stage Pro Telemetry Matchday buttons & selects
      try {
        const loadSite = (f) => load(site, f, ctx);
        return json(await hostFlowInteraction(i, env, await memberOf(i, who, env), who, loadSite));
      } catch (e) { return json(privateNote(`⚠️ ${e.message}`)); }
    }
    if (i.type === 3 && /^norex:ev:\d+:\w+$/.test(i.data?.custom_id ?? '')) { // P3.3 ✅ ❔ ❌ on legacy event posts
      try { return json(await eventButton(i, env, who)); } catch (e) { return json(privateNote(`⚠️ ${e.message}`)); }
    }
    if (i.type === 3 && CHECKIN_RE.test(i.data?.custom_id ?? '')) { // ✅ Check in on the check-in post
      try { return json(await checkinButton(i, env, who)); } catch (e) { return json(privateNote(`⚠️ ${e.message}`)); }
    }
    if (i.type === 3 && /^norex:play:\d+:learned$/.test(i.data?.custom_id ?? '')) { // BE1 ✅ Learned it on a shared play
      try { return json(await playButton(i, env, who)); } catch (e) { return json(privateNote(`⚠️ ${e.message}`)); }
    }
    if (i.type === 2 && MEMBER_COMMANDS.has(i.data.name)) { // P7.4 commands that read the member database
      try {
        const loadSite = (f) => load(site, f, ctx);
        const club = await loadSite('club');
        return json(await memberCommand(i, env, who, site, {
          load: loadSite, playerMessage: async (p, o) => playerMessage(p, club, site, await loadSite('cards').catch(() => null), { ...o, env, origin: new URL(request.url).origin }),
          top: async (stat) => ({ type: 4, data: await command({ name: 'top', options: [{ name: 'stat', value: stat }] }, site, ctx, { env }) }),
        }));
      } catch (e) {
        return json(privateNote(`⚠️ ${e.message}`));
      }
    }
    if (i.type === 2 && i.data.name === 'insights') return insightsCommand(i, env, ctx, site, who);
    if (i.type === 2) {
      try {
        // P7.2: /last carries the same "Show my match" controls as the auto-posted result, inside its panel.
        const data = await command(i.data, site, ctx, { matchControls: flagOn(env, who, 'discordMatch'), env, origin: new URL(request.url).origin });
        return json({ type: 4, data });
      } catch (e) {
        return json(privateNote(`⚠️ ${e.message}`));
      }
    }
    return new Response('Unhandled', { status: 400 });
    };
    return cmdName ? shapeReply(env, cmdName, await respond(), cmdSettings) : respond();
  },

  // BE9's background jobs (JOBS queue, BE0) – currently just the insight writer; refreshStatInsights()
  // only enqueues a key whose fact pack actually changed, so this rebuilds the pack and writes it.
  async queue(batch, env, ctx) {
    env = appEnv(await withOrgEnv(env), 'core');
    const site = (env.SITE_URL || '').replace(/\/?$/, '/');
    const loadSite = (file) => load(site, file, ctx);
    for (const msg of batch.messages) {
      try {
        if (msg.body?.type === 'statInsight') await handleStatInsightJob(env, loadSite, msg.body.key);
        if (msg.body?.type === 'hubWave') await handleHubWaveJob(env, msg.body.to, msg.body.from);
        msg.ack();
      } catch (e) { console.log('queue job failed', msg.body?.type, e.message); msg.retry(); }
    }
  },
};

// ---------- Discord signature check (Ed25519) ----------
async function verify(req, body, publicKey) {
  const sig = req.headers.get('X-Signature-Ed25519');
  const ts = req.headers.get('X-Signature-Timestamp');
  if (!sig || !ts || !publicKey) return false;
  const hexToBytes = (h) => new Uint8Array(h.match(/.{2}/g).map((b) => parseInt(b, 16)));
  try {
    const key = await crypto.subtle.importKey('raw', hexToBytes(publicKey), { name: 'Ed25519' }, false, ['verify']);
    return await crypto.subtle.verify('Ed25519', key, hexToBytes(sig), new TextEncoder().encode(ts + body));
  } catch {
    return false;
  }
}

// The Discord user behind an interaction, as a permissions user (roles only – `claimed` is not needed here).
function discordUser(env, i) {
  const u = i.member?.user ?? i.user;
  return { u: u?.id, role: u?.id ? discordRole(env, u.id, i.member?.roles ?? []) : 'guest' };
}

// ---------- P2.5 /syncroles (managers): re-sync the ✅ Verified role for every decided claim ----------
// Deferred reply (type 5) – the Discord calls can take longer than the 3-second limit – then the result is patched in.
function syncRolesCommand(i, env, ctx, site, who) {
  if (!can(who, 'roles.sync') || !flagOn(env, who, 'roleSync')) return json(privateNote('🔒 Managers only (and role sync is not switched on for you yet).'));
  if (!env.DB) return json(privateNote('⚠️ The member database is not connected.'));
  ctx.waitUntil((async () => {
    let content;
    try {
      const r = await syncAll(env, (f) => load(site, f, ctx));
      content = r.error && !r.added && !r.removed
        ? `⚠️ Role sync failed.\n${ROLE_HELP[r.error] ?? r.error}`
        : [`🪪 **Role sync done** – ✅ Verified given to **${r.added}**, taken from **${r.removed}**${r.failed ? ` · ⚠️ ${r.failed} failed` : ''}.`,
          r.positions?.length ? `📍 Position roles used: ${r.positions.join(', ')}` : '📍 No GK / DEF / MID / FWD roles in the server – only ✅ Verified is used (create them to add positions).',
          r.left ? `⏭️ ${r.left} more to go – run **/syncroles** again.` : '',
          r.error ? ROLE_HELP[r.error] ?? r.error : ''].filter(Boolean).join('\n');
    } catch (e) {
      content = `⚠️ ${e.message}`;
    }
    await fetch(`https://discord.com/api/v10/webhooks/${env.DISCORD_APP_ID}/${i.token}/messages/@original`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(panelEdit(noteMsg(content))),
    }).catch((e) => console.log('syncroles reply failed', e.message));
  })());
  return json(DEFER_PANEL(true));
}

// ---------- /exportcontent (owner): dump guide/rule/playstyle/announcement channels to the owner's DMs ----------
function exportContentCommand(i, env, ctx, who) {
  if (!can(who, 'settings.bot')) return json(privateNote('🔒 Owner only.'));
  const opts = Object.fromEntries(flatOptions(i.data.options).map(o => [o.name,o.value]));
  const options = {...opts,channelId:opts.channel || i.channel_id};
  ctx.waitUntil((async () => {
    let content;
    try {
      const r = await exportContent(env, who, options);
      content = `📬 Sent to your DMs – ${r.channels.map((n) => `#${n}`).join(', ')} (${r.scanned} scanned, ${r.matched} matched, ${r.messages} DMs).`;
    } catch (e) {
      content = `⚠️ ${e.message}`;
    }
    await fetch(`https://discord.com/api/v10/webhooks/${env.DISCORD_APP_ID}/${i.token}/messages/@original`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(panelEdit(noteMsg(content))),
    }).catch((e) => console.log('exportcontent reply failed', e.message));
  })());
  return json(DEFER_PANEL(true));
}

// ---------- /aispike (owner): P11.1 one-off test of the Workers AI text + image models ----------
function aiSpikeCommand(i, env, ctx, who) {
  if (!can(who, 'settings.bot')) return json(privateNote('🔒 Owner only.'));
  ctx.waitUntil((async () => {
    let content;
    try {
      content = spikeReport(await runSpike(env, who));
    } catch (e) {
      content = `⚠️ ${e.message}`;
    }
    await fetch(`https://discord.com/api/v10/webhooks/${env.DISCORD_APP_ID}/${i.token}/messages/@original`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(panelEdit(noteMsg(content))),
    }).catch((e) => console.log('aispike reply failed', e.message));
  })());
  return json(DEFER_PANEL(true));
}

// ---------- /profanitysetup (owner): P11.4 create/update the Discord AutoMod rule + alert channel ----------
function profanitySetupCommand(i, env, ctx, who) {
  if (!can(who, 'settings.bot')) return json(privateNote('🔒 Owner only.'));
  const channel = flatOptions(i.data.options).find((o) => o.name === 'channel')?.value;
  ctx.waitUntil((async () => {
    let content;
    try {
      await setupAutoMod(env, who, channel);
      content = `✅ AutoMod profanity rule is set – alerts go to <#${channel}>, and the 10-min cron now turns them into strikes (3 = auto-warning, 5 = 24h auto-mute). If this fails silently, check the bot's role has **Manage Server** in Server Settings → Roles.`;
    } catch (e) {
      content = `⚠️ ${e.message}`;
    }
    await fetch(`https://discord.com/api/v10/webhooks/${env.DISCORD_APP_ID}/${i.token}/messages/@original`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(panelEdit(noteMsg(content))),
    }).catch((e) => console.log('profanitysetup reply failed', e.message));
  })());
  return json(DEFER_PANEL(true));
}

// A deferred reply that will be edited into a design-system panel has to say so up front (the layout flag can't be
// changed by the edit), and the edit itself carries only the components.
const DEFER_PANEL = (priv) => ({ type: 5, data: { flags: (1 << 15) | (priv ? 64 : 0) } });
// A deferred command's finished answer as a panel: steel when it's a warning, club red otherwise.
const noteMsg = (content) => message({ accent: /^(⚠|🔒|❌)/u.test(content) ? 'steel' : 'red', blocks: [text(String(content).replace(/^(⚠️|🔒|❌)\s*/u, ''))] });
const panelEdit = (m) => ({ flags: 1 << 15, components: m.components, allowed_mentions: m.allowed_mentions ?? { parse: [] } });

// ---------- /insight (public, flag `statInsights`): BE9's stored stat insight as an embed – read-only, no writer call ----------
async function insightCommand(i, env, ctx, site, who) {
  if (!flagOn(env, who, 'statInsights')) return json(privateNote('🔒 Club insights are not switched on for you yet.'));
  const opponent = flatOptions(i.data.options).find((o) => o.name === 'opponent')?.value;
  if (opponent) { // head to head: may need the writer (slow) → deferred reply, then patched
    ctx.waitUntil((async () => {
      const out = await discordH2hEmbed(env, (f) => load(site, f, ctx), opponent, who).catch((e) => ({ error: `⚠️ ${e.message}` }));
      await fetch(`https://discord.com/api/v10/webhooks/${env.DISCORD_APP_ID}/${i.token}/messages/@original`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(panelEdit(out.error ? notice(out.error) : out.embed)),
      }).catch((e) => console.log('insight h2h reply failed', e.message));
    })());
    return json(DEFER_PANEL(false));
  }
  const stat = flatOptions(i.data.options).find((o) => o.name === 'stat')?.value ?? 'club';
  const out = await discordInsightEmbed(env, stat, who.role).catch((e) => ({ error: `⚠️ ${e.message}` }));
  if (out.error) return json(privateNote(out.error));
  return json({ type: 4, data: out.embed });
}

// ---------- Quote card (PF-024 Item 10, flag `quoteCard`): message context menu → share picture, public in the channel ----------
async function quoteCardCommand(i, env, ctx, who) {
  if (!flagOn(env, who, 'quoteCard')) return json(privateNote('🔒 The quote card is not switched on for you yet.'));
  const model = quoteModel(i.data.resolved?.messages?.[i.data.target_id], i.data.resolved);
  if (!model) return json(privateNote('⚠️ I can only make a card from a message with text, written by a person.'));
  const uid = i.member?.user?.id ?? i.user?.id ?? null;
  if (!(await spendQuote(env, uid))) return json(privateNote('⚠️ Easy – that is a lot of quote cards this hour. Try again later.'));
  const byLine = i.member?.nick || i.member?.user?.global_name || i.member?.user?.username || null;
  ctx.waitUntil((async () => {
    let msg;
    try {
      const drawn = imagesReady(env) ? await drawQuote(env, model) : { error: 'no image binding' };
      if (drawn.error) console.log('quote card draw failed:', drawn.error);
      msg = quoteMessage(env, model, drawn.url ?? null, { byLine });
    } catch (e) {
      msg = noteMsg(`⚠️ ${e.message}`);
    }
    await fetch(`https://discord.com/api/v10/webhooks/${env.DISCORD_APP_ID}/${i.token}/messages/@original`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(panelEdit(msg)),
    }).catch((e) => console.log('quote card reply failed', e.message));
  })());
  return json(DEFER_PANEL(false));
}

// ---------- Translator (PF-024 Item 9, flag `translate`): message context menu + /translate /enhance /language, text goes to Workers AI only ----------
async function translatorCommand(i, env, ctx, who) {
  if (!flagOn(env, who, 'translate')) return json(privateNote('🔒 The translator is not switched on for you yet.'));
  const uid = i.member?.user?.id ?? i.user?.id ?? null, opt = (n) => flatOptions(i.data.options).find((o) => o.name === n)?.value;
  const name = i.data.name;
  if (name === 'language') {
    const code = opt('language');
    return json(privateNote((await setLanguage(env, uid, code)) ? `🌐 Done – I will translate into ${LANG_NAME[code]} for you.` : '⚠️ I could not save that language.'));
  }
  let input = opt('text');
  if (name === 'Translate message') { // the text arrives inside the interaction: no Message Content intent needed
    const target = i.data.resolved?.messages?.[i.data.target_id];
    input = target?.content || target?.message_snapshots?.[0]?.message?.content || '';
    if (!input) return json(privateNote('⚠️ That message has no text to translate.'));
    if (target?.author?.bot) return json(privateNote('⚠️ I only translate what people write.'));
  }
  const byLine = i.member?.nick || i.member?.user?.global_name || i.member?.user?.username || null;
  ctx.waitUntil((async () => {
    let msg;
    try {
      if (name === 'enhance') {
        const r = await enhanceText(env, { input, level: opt('level'), tone: opt('tone') ?? 'professional', to: opt('to'), who: uid });
        msg = r.ok ? enhanceMessage(env, r, { byLine }) : noteMsg(`⚠️ ${r.error}`);
      } else {
        const to = opt('to') ?? (await languageOf(env, uid));
        const r = await translateText(env, { input, to, tone: opt('tone') ?? 'standard', who: uid });
        msg = r.ok ? translationMessage(env, r, { original: name === 'Translate message' ? input : null, byLine }) : noteMsg(`⚠️ ${r.error}`);
      }
    } catch (e) {
      msg = noteMsg(`⚠️ ${e.message}`);
    }
    await fetch(`https://discord.com/api/v10/webhooks/${env.DISCORD_APP_ID}/${i.token}/messages/@original`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(panelEdit(msg)),
    }).catch((e) => console.log('translator reply failed', e.message));
  })());
  return json(DEFER_PANEL(false)); // public by design: the translation is for the whole channel
}

// ---------- /ask (public, flag-gated): P11.11 AI club chatbot – site JSON stats as context for the text model ----------
function askCommand(i, env, ctx, site, who) {
  if (!flagOn(env, who, 'ask')) return json(privateNote('🔒 The /ask chatbot is not switched on for you yet.'));
  if (!env.AI) return json(privateNote('⚠️ The AI binding is not connected.'));
  const question = flatOptions(i.data.options).find((o) => o.name === 'question')?.value;
  if (!question) return json(privateNote('⚠️ Ask a question.'));
  ctx.waitUntil((async () => {
    let content;
    try {
      const [club, players] = await Promise.all([load(site, 'club', ctx), load(site, 'players', ctx)]);
      content = (await askAnswer(env, question, buildAskContext(club, players))) ?? "🤔 Couldn't come up with an answer to that – try rephrasing.";
    } catch (e) {
      content = `⚠️ ${e.message}`;
    }
    await fetch(`https://discord.com/api/v10/webhooks/${env.DISCORD_APP_ID}/${i.token}/messages/@original`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(panelEdit(noteMsg(content))),
    }).catch((e) => console.log('ask reply failed', e.message));
  })());
  return json(DEFER_PANEL(true));
}

// ---------- /insights (managers): Club Intelligence report – Discord server + club data → scores and advice ----------
function insightsCommand(i, env, ctx, site, who) {
  if (!can(who, 'insights.view') || !flagOn(env, who, 'insights')) return json(privateNote('🔒 Managers only (and Club Intelligence is not switched on for you yet).'));
  if (!env.DB) return json(privateNote('⚠️ The member database is not connected.'));
  ctx.waitUntil((async () => {
    let body, more = [];
    try {
      const [first, ...rest] = reportMessages(await insightsNow(env, (f) => load(site, f, ctx)), site, env);
      body = first; more = rest;
    } catch (e) {
      body = notice('Could not build the report', e.message === 'no-access' ? "The bot can't see the server – check it is still in the server with **View Channels**." : e.message);
    }
    await fetch(`https://discord.com/api/v10/webhooks/${env.DISCORD_APP_ID}/${i.token}/messages/@original`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(panelEdit(body)),
    }).catch((e) => console.log('insights reply failed', e.message));
    for (const m of more) { // the detail panel arrives as a second private message
      await fetch(`https://discord.com/api/v10/webhooks/${env.DISCORD_APP_ID}/${i.token}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...m, flags: m.flags | 64 }),
      }).catch((e) => console.log('insights detail failed', e.message));
    }
  })());
  return json(DEFER_PANEL(true));
}

const json = (obj) => new Response(JSON.stringify(obj), { headers: { 'Content-Type': 'application/json' } });
// Interaction replies (type 4 message, 7 update) get a banner by command or by button id; ephemeral or not, V2 panels only.
function jsonBanner(obj, i, env) {
  try {
    if (obj?.data?.flags && (obj.type === 4 || obj.type === 7)) {
      const name = i.type === 2 ? bannerForCommand(i.data?.name) : i.type === 3 || i.type === 5 ? bannerForComponent(i.data?.custom_id) : null;
      const framed = name ? withBanner(obj.data, bannerUrl(env, name), BANNER_SPEC[name]?.title) : obj.data;
      return json({ ...obj, data: withNotice(framed, env) }); // a compact private notice that got no family banner gets its notice strip (section 9)
    }
  } catch { /* a banner is decoration: never block the reply */ }
  return json(obj);
}

// ---------- club crest proxy (P1.6) ----------
// EA's crest CDN sends no CORS header, so the site can't draw opponent crests onto the result-graphic canvas.
// /crest/<assetId>.png fetches only from that CDN and adds one; cached at the edge for a week.
const CREST_CDN = 'https://eafc24.content.easports.com/fifa/fltOnlineAssets/24B23FDE-7835-41C2-87A2-F453DFDB2E82/2024/fcweb/crests/256x256/l';
async function crestProxy(path, ctx) {
  const id = path.match(/^\/crest\/(\d{1,12})\.png$/)?.[1];
  if (!id) return new Response('Not found', { status: 404 });
  const key = new Request(`https://crest.cache/${id}.png`);
  const hit = await caches.default.match(key);
  if (hit) return hit;
  const r = await fetch(`${CREST_CDN}${id}.png`, { cf: { cacheTtl: 604800 } });
  if (!r.ok || !(r.headers.get('Content-Type') || '').startsWith('image/')) return new Response('Not found', { status: 404, headers: { 'Access-Control-Allow-Origin': '*' } });
  const res = new Response(r.body, { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=604800', 'Access-Control-Allow-Origin': '*' } });
  ctx.waitUntil(caches.default.put(key, res.clone()));
  return res;
}

// ---------- data (cached for 5 minutes at Cloudflare's edge) ----------
async function load(site, file, ctx) {
  const url = `${site}api/${file}.json`;
  const cache = caches.default;
  let res = await cache.match(url);
  if (!res) {
    res = await fetch(url, { cf: { cacheTtl: 300 }, signal: AbortSignal.timeout(8000) }).catch(() => null);
    if (!res?.ok) throw new Error('Could not reach the club site right now (timed out) – try again in a moment.');
    res = new Response(res.body, res);
    res.headers.set('Cache-Control', 'max-age=300');
    ctx.waitUntil(cache.put(url, res.clone()));
  }
  return res.json();
}

async function autocomplete(i, site, ctx) {
  const focused = flatOptions(i.data.options).find((o) => o.focused);
  const q = String(focused?.value ?? '').toLowerCase();
  if (focused?.name === 'opponent') { // /insight opponent: the 32 EA clubs in h2h.json
    const h2h = await load(site, 'h2h', ctx).catch(() => []);
    return h2h.filter((e) => e.n.toLowerCase().includes(q)).sort((a, b) => b.p - a.p).slice(0, 25)
      .map((e) => ({ name: `${e.n} · ${e.w}W ${e.d}D ${e.l}L`.slice(0, 100), value: String(e.o) }));
  }
  const players = await load(site, 'players', ctx);
  return players
    .filter((p) => p.n.toLowerCase().includes(q))
    .sort((a, b) => (b.home - a.home) || (b.s?.gp ?? 0) - (a.s?.gp ?? 0))
    .slice(0, 25)
    .map((p) => ({ name: `${p.n}${p.home ? ' ⭐' : ''} · ${p.c[0] ?? ''}`.slice(0, 100), value: p.k }));
}

function flatOptions(opts = []) {
  return opts.flatMap((o) => (o.options ? flatOptions(o.options) : [o]));
}

function findPlayer(players, v) {
  const q = String(v).toLowerCase();
  return players.find((p) => p.k === v) ?? players.find((p) => p.n.toLowerCase() === q) ?? players.find((p) => p.n.toLowerCase().includes(q));
}

// ---------- commands ----------
// Every reply follows the design system (bot/ui.js): one panel, a header, a drawn card from scripts/cards.mjs for every stat
// or match, a footer line and buttons last. A card that isn't drawn yet (new match, card step failed) falls back to text.
const r1 = (v) => (+v || 0).toFixed(1);
const goalsLine = (m) => (m.scorers ?? []).map((s) => `${s.n}${s.g > 1 ? ` ×${s.g}` : ''}`).join(', ');
async function command(data, site, ctx, { matchControls = false, env = {}, origin } = {}) {
  const opt = Object.fromEntries(flatOptions(data.options).map((o) => [o.name, o.value]));
  const club = await load(site, 'club', ctx);
  const deck = await load(site, 'cards', ctx).catch(() => null); // drawn cards manifest
  const updated = 'Updates every 10 min';
  const brand = (s) => `${club.name} · ${s}`;

  switch (data.name) {
    case 'club': {
      const gd = club.gf - club.ga;
      const card = cardUrl(deck, 'club');
      return message({ blocks: [
        header({ eyebrow: brand('Club'), title: club.name, sub: `Division ${club.division ?? '–'} · Skill rating ${club.skill ?? '–'}${club.streak > 1 ? ` · 🔥 ${club.streak} win streak` : ''}`, thumb: card ? null : club.crest }),
        cards(card && { url: card, alt: `${club.w} wins, ${club.d} draws, ${club.l} losses` }),
        !card && facts([['Record', `${club.w}W ${club.d}D ${club.l}L (${club.gp} played)`], ['Goals', `${club.gf} scored · ${club.ga} conceded (${gd >= 0 ? '+' : ''}${gd})`], ['Form', [...club.form].reverse().map((r) => RESULT_ICON[r]).join('') || '–']]),
        footer(`${updated} · newest result on the right`),
        buttons([{ label: 'Club site', url: club.url }, club.apply && { label: 'Trials', url: club.apply }]),
      ] });
    }
    case 'last': {
      const m = club.matches[0];
      if (!m) return notice('No matches yet', 'The first result shows up here a few minutes after it’s played.');
      const score = cardUrl(deck, 'match', m.id, 'score'), field = cardUrl(deck, 'match', m.id, 'field');
      const avg = m.ps?.length ? m.ps.reduce((t, p) => t + (+p.r || 0), 0) / m.ps.length : null;
      const kind = { friendly: 'Friendly', playoff: 'Playoff' }[m.type] ?? 'League';
      return message({ accent: resultAccent(m.res), blocks: [
        tagBlock(m.tag, kind),
        header({ eyebrow: brand(`Match centre · ${kind}`), title: `${club.name} ${m.gf}–${m.ga} ${m.opp}`, sub: `<t:${m.ts}:f> · ${{ W: 'Win', D: 'Draw', L: 'Defeat' }[m.res]}`, thumb: score ? null : club.crest }),
        cards(score && { url: score, alt: `${club.name} ${m.gf}–${m.ga} ${m.opp}` }),
        facts([[`${it('goal')} Goals`, goalsLine(m) || 'none'], ['📊 Team rating', avg != null ? r1(avg) : null]]),
        m.motm ? await (async () => { // man of the match gets a row with their face (card if shipped, else Discord picture)
          const star = m.ps?.find((p) => p.n === m.motm);
          const face = star && (await playerFaces(env, [star.k], { origin })).get(String(star.k));
          return face ? side(`${it('motm')} **Man of the match**\n${m.motm}${star?.r ? ` · ${r1(star.r)}` : ''}`, thumb(face)) : facts([[`${it('motm')} Man of the match`, m.motm]]);
        })() : null,
        sep(),
        field ? [label('Field view · ratings'), cards({ url: field, alt: 'Our players on the pitch with their match ratings' })]
          : m.ps?.length ? text((m.ps ?? []).slice().sort((a, b) => b.r - a.r).map((p) => `\`${r1(p.r)}\` ${p.n}`).join('\n')) : null,
        footer(`Gold = man of the match · green 7+ · orange 6–6.9 · red under 6 · ${updated}`),
        matchControls && m.ps?.length ? matchComponents(m.id, m.ps, m.url).slice(0, 1) : null,
        buttons([matchControls && m.ps?.length && { label: 'My match', id: `norex:mme:${m.id}`.slice(0, 100), emoji: '🙋' }, cardUrl(deck, 'match', m.id, 'box') && { label: 'Box score', id: `norex:box:${m.id}`.slice(0, 100), emoji: '📊' }, { label: 'Match report', url: m.url }]),
      ] });
    }
    case 'results': {
      const n = Math.min(10, Math.max(1, opt.count ?? 5)); // one drawn card per count (scripts/cards.mjs RESULT_COUNTS): the picture, the title and the W/D/L line always agree
      const list = club.matches.slice(0, n), card = list.length ? cardUrl(deck, 'results', String(list.length)) : null;
      const title = list.length === 1 ? 'Last result' : `Last ${list.length} results`;
      return message({ blocks: [
        header({ eyebrow: brand('Results'), title, sub: list.length ? `${list.filter((m) => m.res === 'W').length}W ${list.filter((m) => m.res === 'D').length}D ${list.filter((m) => m.res === 'L').length}L` : 'No matches yet' }),
        cards(card && { url: card, alt: title }),
        !card && list.length ? text(list.map((m) => `${RESULT_ICON[m.res]} **${m.gf}–${m.ga}** vs [${m.opp}](${m.url})${m.scorers.length ? ` · ${goalsLine(m)}` : ''}`).join('\n')) : null,
        footer(updated),
        buttons([{ label: 'All results', url: `${club.url}results.html` }]),
      ] });
    }
    case 'player': {
      const players = await load(site, 'players', ctx);
      const p = findPlayer(players, opt.gamertag);
      if (!p) return notice(`No player called ${opt.gamertag}`, 'Start typing and pick a name from the list.');
      return playerMessage(p, club, site, deck, { env, origin });
    }
    case 'compare': {
      const players = await load(site, 'players', ctx);
      const a = findPlayer(players, opt.player1), b = findPlayer(players, opt.player2);
      if (!a || !b) return notice('Couldn’t find both players', 'Pick both names from the list as you type.');
      const cmpCard = cardUrl(deck, 'compare', ...[a.k, b.k].sort());
      return message({ blocks: [
        header({ eyebrow: brand('Compare'), title: `${a.n} vs ${b.n}`, sub: `${a.pos} vs ${b.pos} · club stats this season` }),
        cmpCard ? cards({ url: cmpCard, alt: `${a.n} and ${b.n} compared stat by stat` }) : cards(cardUrl(deck, 'player', a.k), cardUrl(deck, 'player', b.k)),
        cmpCard ? null : cmpBlocks(a, b),
        footer('◀ marks the better number · the site has the radar chart'),
        buttons([{ label: 'Compare on the site', url: `${site}players.html#compare=${encodeURIComponent(a.k)},${encodeURIComponent(b.k)}` }]),
      ] });
    }
    case 'top': {
      const players = (await load(site, 'players', ctx)).filter((p) => p.home && p.s && p.src === 'club');
      const stat = opt.stat ?? 'goals';
      const F = { goals: ['Top scorers', (p) => p.s.g], assists: ['Most assists', (p) => p.s.a], rating: ['Best average rating (3+ games)', (p) => (p.s.gp >= 3 ? p.s.r : 0), 1], motm: ['Most MOTM awards', (p) => p.s.m], games: ['Most appearances', (p) => p.s.gp],
        interceptions: ['Interceptions per game', (p) => (p.i?.n >= 3 ? p.i.pg.int : 0), 1], won: ['Possession won per game', (p) => (p.i?.n >= 3 ? p.i.pg.won : 0), 1], aerials: ['Aerial duels won per game', (p) => (p.i?.n >= 3 ? p.i.pg.aer : 0), 1], positioning: ['Best positioning (in position %)', (p) => (p.i?.n >= 3 ? p.i.r.pos ?? 0 : 0)], ga: ['Goals + assists', (p) => p.s.g + p.s.a] };
      const [title, f, dec = 0] = F[stat] ?? F.goals;
      const list = players.map((p) => [p, f(p)]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 10);
      const card = cardUrl(deck, 'top', stat);
      const medal = [it('first'), it('second'), it('third')];
      return message({ blocks: [
        header({ eyebrow: brand('Leaderboard'), title, sub: list[0] ? `${list[0][0].n} leads with ${list[0][1].toFixed(dec)}` : 'No games logged yet' }),
        cards(card && { url: card, alt: title }),
        !card ? text(list.map(([p, v], i) => `${medal[i] ?? `\`${i + 1}.\``} [${p.n}](${site}players/${encodeURIComponent(p.k)}.html) — **${v.toFixed(dec)}**`).join('\n') || 'No data yet.') : null,
        footer(updated),
        buttons([{ label: 'All leaderboards', url: `${club.url}stats.html` }]),
      ] });
    }
    case 'site':
      return message({ blocks: [
        header({ eyebrow: brand('Links'), title: 'The club site', sub: 'Results, stats, the squad, the Squad Hub and trials', thumb: club.crest }),
        buttons([{ label: 'Website', url: club.url }, { label: 'Squad Hub', url: `${club.url}members.html` }, club.apply && { label: 'Trials', url: club.apply }]),
      ] });
    default:
      return notice('Unknown command');
  }
}

// /player and /me share this: header with the club crest, the drawn player card, then career + recent form as text.
// /compare when the drawn card for this pair is not there yet (the bot cannot draw on the fly). Same design system as the other replies:
// label headers, short lines that wrap cleanly on a phone, the better number in bold with a ◀, and the event data (per game, from EA's
// event counters) baked in as its own section. A stat neither player has is left out. The drawn card (scripts/cards.mjs compareCard) holds the same rows.
function cmpBlocks(a, b) {
  const num = (v, dec) => (+v || 0).toFixed(dec);
  const line = ([k, x, y, dec = 0]) => {
    const xa = +num(x, dec), ya = +num(y, dec); // compare what is shown, so 7.7 vs 7.7 is a tie
    return `**${k}**  ${xa > ya ? `**${num(xa, dec)}** ◀` : num(xa, dec)}  ·  ${ya > xa ? `**${num(ya, dec)}** ◀` : num(ya, dec)}`;
  };
  const keep = (rows) => rows.filter(([, x, y]) => (+x || 0) + (+y || 0) > 0);
  const season = keep([['OVR', a.ovr, b.ovr], ['Games', a.s?.gp, b.s?.gp], ['Goals', a.s?.g, b.s?.g], ['Assists', a.s?.a, b.s?.a], ['Rating', a.s?.r, b.s?.r, 1], ['MOTM', a.s?.m, b.s?.m], ['Pass %', a.s?.p, b.s?.p], ['Tackle %', a.s?.t, b.s?.t], ['Win %', a.s?.w, b.s?.w]]);
  const events = keep([['Interceptions / game', a.i?.pg?.int, b.i?.pg?.int, 1], ['Aerials won / game', a.i?.pg?.aer, b.i?.pg?.aer, 1], ['Possession won / game', a.i?.pg?.won, b.i?.pg?.won, 1], ['In position %', a.i?.r?.pos, b.i?.r?.pos]]);
  return [
    text(`**${a.n}**  ·  **${b.n}**`),
    season.length ? [label('Season'), text(season.map(line).join('\n'))] : null,
    events.length ? [label('From the event data'), text(events.map(line).join('\n'))] : null,
  ];
}

// The one line of text under a /player card: an insight (how the form compares with the season), never a copy of the numbers. The event
// data (interceptions, aerials, possession, forward passes, in position) is drawn into the card itself and is not repeated as text.
function playerInsight(p) {
  const tr = (p.tr ?? []).map(Number).filter((x) => x > 0);
  const avg = p.s?.gp >= 3 && p.s.r ? +p.s.r : null;
  if (tr.length < 3 || !avg) return null;
  const last = tr.slice(-3), form = last.reduce((t, x) => t + x, 0) / last.length, d = form - avg;
  if (d >= 0.4) return `📈 **In form.** The last ${last.length} games average ${r1(form)}, ${r1(d)} above the season (${r1(avg)}).`;
  if (d <= -0.4) return `📉 **A quieter spell.** The last ${last.length} games average ${r1(form)}, ${r1(-d)} under the season (${r1(avg)}).`;
  return `➖ **Steady.** The last ${last.length} games average ${r1(form)}, level with the season (${r1(avg)}).`;
}

async function playerMessage(p, club, site, deck, { eyebrow = 'Player card', env = {}, origin } = {}) {
  const s = p.s, c = p.car;
  const card = cardUrl(deck, 'player', p.k);
  const recent = (p.tr ?? []).slice(-5);
  const insight = playerInsight(p);
  const dot = (r) => (r >= 8 ? '🟢' : r >= 7 ? '🟡' : r >= 6 ? '🟠' : '🔴');
  return message({ blocks: [
    header({ eyebrow: `${club.name} · ${eyebrow}`, title: `${p.n}${p.ovr ? ` · ${p.ovr} OVR` : ''}`, sub: `${p.pos} · ${p.c.join(', ')}`, thumb: (await playerFaces(env, [p.k], { origin })).get(String(p.k)) || p.crest }),
    cards(card && { url: card, alt: `${p.n}: season stats and match ratings` }),
    !card && s?.gp ? facts([[p.src === 'archive' ? `${p.sc ?? 'Club'} (archived matches)` : `${p.sc ?? 'Club'} this season`, `${s.gp} games · ${s.g} goals · ${s.a} assists · rating ${r1(s.r)} · MOTM ${s.m}`]]) : null,
    facts([['🌍 Career', c?.gp ? `${c.gp} games · ${c.g} goals · ${c.a} assists · rating ${r1(c.r)}` : null], ['📈 Last 5', recent.length ? `${recent.map((r) => `${dot(r)} ${r1(r)}`).join('  ')}  → newest` : null]]),
    insight ? text(insight) : null,
    footer('Updates every 10 min · career covers every club'),
    buttons([{ label: 'Full profile', url: `${site}players/${encodeURIComponent(p.k)}.html` }]),
  ] });
}

export { ChatRoom } from './chatroom.js'; // P6.3b live chat rooms (Durable Object)
export { ClubRoom } from './clubroom.js'; // BE0 live rooms (Locker/Dugout/Studio broadcast)
export { StudioBridge } from './studiobridge.js'; // Player Studio: the one line to the owner's computer
export { HubRoom } from './hubroom.js'; // BE8 Hub live presence/waves (Durable Object)
