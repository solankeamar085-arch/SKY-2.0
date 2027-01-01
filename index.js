import 'dotenv/config';
import { startBot } from './src/bot.js';
import { logger } from './src/logger.js';

for (const key of ['DISCORD_TOKEN', 'CLIENT_ID']) {
  if (!process.env[key]) {
    logger.error(`Missing required environment variable: ${key}`);
    process.exit(1);
  }
}

startBot().catch((error) => {
  logger.error('Fatal startup error', error);
  process.exit(1);
});

process.on('unhandledRejection', (reason) => logger.error('Unhandled rejection', reason));
process.on('uncaughtException', (error) => {
  logger.error('Uncaught exception', error);
  process.exit(1);
});
