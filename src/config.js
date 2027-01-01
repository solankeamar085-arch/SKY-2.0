export const config = {
  token: process.env.DISCORD_TOKEN,
  clientId: process.env.CLIENT_ID,
  port: Number(process.env.PORT || 3000),
  pollIntervalMs: Math.max(60_000, Number(process.env.POLL_INTERVAL_MS || 120_000)),
  dataDir: process.env.DATA_DIR || './data',
  webhookSecret: process.env.WEBHOOK_SECRET || '',
};
