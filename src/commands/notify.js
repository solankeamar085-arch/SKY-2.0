import { SlashCommandBuilder, PermissionFlagsBits, ChannelType } from 'discord.js';
import { randomUUID } from 'node:crypto';
import { getGuild, updateGuild } from '../storage.js';
import { normalizeFeedUrl, readFeed } from '../providers/rss.js';

export const data = new SlashCommandBuilder()
  .setName('notify')
  .setDescription('Manage SKY 2.0 server notifications')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addSubcommand((s) => s.setName('setup').setDescription('Set the notification destination')
    .addChannelOption((o) => o.setName('channel').setDescription('Text channel for alerts').addChannelTypes(ChannelType.GuildText).setRequired(true)))
  .addSubcommand((s) => s.setName('add').setDescription('Add an RSS, Atom or YouTube feed')
    .addStringOption((o) => o.setName('url').setDescription('Public feed URL').setRequired(true).setMaxLength(1000)))
  .addSubcommand((s) => s.setName('remove').setDescription('Remove a feed')
    .addStringOption((o) => o.setName('id').setDescription('Feed ID shown by /notify list').setRequired(true)))
  .addSubcommand((s) => s.setName('list').setDescription('List configured feeds'))
  .addSubcommand((s) => s.setName('pause').setDescription('Pause notifications'))
  .addSubcommand((s) => s.setName('resume').setDescription('Resume notifications'))
  .addSubcommand((s) => s.setName('test').setDescription('Send a test notification'));

export async function execute(interaction) {
  const sub = interaction.options.getSubcommand();
  const guildId = interaction.guildId;
  if (!guildId) return interaction.reply({ content: 'This command can only be used in a server.', ephemeral: true });

  if (sub === 'setup') {
    const channel = interaction.options.getChannel('channel', true);
    await updateGuild(guildId, (g) => { g.channelId = channel.id; });
    return interaction.reply({ content: `Notification destination saved: <#${channel.id}>.`, ephemeral: true });
  }
  if (sub === 'add') {
    await interaction.deferReply({ ephemeral: true });
    try {
      const url = normalizeFeedUrl(interaction.options.getString('url', true));
      const feed = await readFeed(url);
      const id = randomUUID().slice(0, 8);
      await updateGuild(guildId, (g) => {
        if (g.feeds.some((f) => f.url === url)) throw new Error('This feed is already configured.');
        g.feeds.push({ id, url, name: feed.title, seen: feed.items.map((item) => item.id).slice(-100) });
      });
      return interaction.editReply(`Added **${feed.title}** (ID: \`${id}\`). New posts from now on will be announced.`);
    } catch (error) {
      return interaction.editReply(`Could not add feed: ${error.message}`);
    }
  }
  if (sub === 'remove') {
    const id = interaction.options.getString('id', true);
    let removed = false;
    await updateGuild(guildId, (g) => {
      const before = g.feeds.length;
      g.feeds = g.feeds.filter((f) => f.id !== id);
      removed = g.feeds.length !== before;
    });
    return interaction.reply({ content: removed ? 'Feed removed.' : 'No feed found with that ID.', ephemeral: true });
  }
  if (sub === 'list') {
    const g = getGuild(guildId);
    const lines = g.feeds.map((f) => `• \`${f.id}\` — **${f.name}**\n  ${f.url}`);
    return interaction.reply({ content: `**Destination:** ${g.channelId ? `<#${g.channelId}>` : 'Not set'}\n**Status:** ${g.paused ? 'Paused' : 'Active'}\n\n${lines.join('\n') || 'No feeds configured yet.'}`, ephemeral: true });
  }
  if (sub === 'pause' || sub === 'resume') {
    await updateGuild(guildId, (g) => { g.paused = sub === 'pause'; });
    return interaction.reply({ content: sub === 'pause' ? 'Notifications paused.' : 'Notifications resumed.', ephemeral: true });
  }
  if (sub === 'test') {
    const g = getGuild(guildId);
    if (!g.channelId) return interaction.reply({ content: 'Set a destination first with /notify setup.', ephemeral: true });
    const channel = await interaction.client.channels.fetch(g.channelId).catch(() => null);
    if (!channel?.isTextBased() || !channel.send) return interaction.reply({ content: 'The saved destination is unavailable or not a text channel.', ephemeral: true });
    await channel.send({ content: 'SKY 2.0 test notification — your destination is working.', allowedMentions: { parse: [] } });
    return interaction.reply({ content: 'Test notification sent.', ephemeral: true });
  }
}
