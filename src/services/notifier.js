import { EmbedBuilder } from 'discord.js';
import { config } from '../config.js';
import { getGuild, updateGuild } from '../storage.js';
import { readFeed } from '../providers/rss.js';
import { logger } from '../logger.js';

const busy = new Set();

export async function pollFeeds(client) {
  const guildIds = Object.keys((await import('../storage.js')).getAllGuilds?.() || {});
  for (const guildId of guildIds) await pollGuild(client, guildId);
}

export async function pollGuild(client, guildId) {
  if (busy.has(guildId)) return;
  busy.add(guildId);
  try {
    const settings = getGuild(guildId);
    if (settings.paused || !settings.channelId || !settings.feeds.length) return;
    const channel = await client.channels.fetch(settings.channelId).catch(() => null);
    if (!channel?.isTextBased() || !channel.send) return;

    for (const feed of settings.feeds) {
      try {
        const result = await readFeed(feed.url);
        const known = new Set(feed.seen || []);
        const fresh = result.items.filter((item) => !known.has(item.id)).reverse().slice(-5);
        for (const item of fresh) {
          const embed = new EmbedBuilder()
            .setColor(0x7C8CFF)
            .setTitle(item.title.slice(0, 256))
            .setURL(item.link)
            .setDescription(item.content || 'A new item has been published.')
            .setFooter({ text: `SKY 2.0 • ${result.title}` })
            .setTimestamp(item.date && !Number.isNaN(Date.parse(item.date)) ? new Date(item.date) : new Date());
          await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
          known.add(item.id);
        }
        if (fresh.length) {
          await updateGuild(guildId, (guild) => {
            const target = guild.feeds.find((entry) => entry.id === feed.id);
            if (target) target.seen = [...known].slice(-100);
          });
        }
      } catch (error) {
        logger.warn(`Feed poll failed for ${feed.url}`, error);
      }
    }
  } finally {
    busy.delete(guildId);
  }
}

export function startPolling(client) {
  const run = async () => {
    const { getAllGuilds } = await import('../storage.js');
    for (const guildId of Object.keys(getAllGuilds())) await pollGuild(client, guildId);
  };
  const timer = setInterval(() => run().catch((error) => logger.error('Polling cycle failed', error)), config.pollIntervalMs);
  timer.unref?.();
  run().catch((error) => logger.error('Initial polling failed', error));
  return () => clearInterval(timer);
}
