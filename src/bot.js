import { Client, GatewayIntentBits, REST, Routes, Events } from 'discord.js';
import { config } from './config.js';
import { logger } from './logger.js';
import { loadStorage } from './storage.js';
import { data as notifyCommand, execute as executeNotify } from './commands/notify.js';
import { startPolling } from './services/notifier.js';
import { startWebhookServer } from './webhook.js';

export async function startBot() {
  await loadStorage();
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    allowedMentions: { parse: [] },
  });

  const rest = new REST({ version: '10' }).setToken(config.token);
  await rest.put(Routes.applicationCommands(config.clientId), { body: [notifyCommand.toJSON()] });
  logger.info('Global slash commands registered.');

  client.once(Events.ClientReady, (readyClient) => {
    logger.info(`Logged in as ${readyClient.user.tag}`);
    startPolling(readyClient);
    startWebhookServer(readyClient);
  });

  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand() || interaction.commandName !== 'notify') return;
    try {
      await executeNotify(interaction);
    } catch (error) {
      logger.error('Command execution failed', error);
      const reply = { content: 'Something went wrong while processing that command. Please try again.', ephemeral: true };
      if (interaction.deferred || interaction.replied) await interaction.followUp(reply).catch(() => {});
      else await interaction.reply(reply).catch(() => {});
    }
  });

  await client.login(config.token);
  return client;
}
