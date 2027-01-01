import express from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from './config.js';
import { getGuild } from './storage.js';
import { logger } from './logger.js';

export function startWebhookServer(client) {
  if (!config.webhookSecret) {
    logger.info('Inbound webhooks disabled: WEBHOOK_SECRET is not configured.');
    return null;
  }

  const app = express();
  app.post('/webhook/:guildId', express.raw({ type: 'application/json', limit: '32kb' }), async (req, res) => {
    const supplied = req.get('x-sky-signature') || '';
    const expected = createHmac('sha256', config.webhookSecret).update(req.body).digest('hex');
    const a = Buffer.from(supplied, 'hex');
    const b = Buffer.from(expected, 'hex');
    if (a.length !== b.length || !timingSafeEqual(a, b)) return res.status(401).json({ error: 'Invalid signature' });

    let payload;
    try { payload = JSON.parse(req.body.toString('utf8')); }
    catch { return res.status(400).json({ error: 'Invalid JSON' }); }
    const title = typeof payload.title === 'string' ? payload.title.slice(0, 240) : 'External update';
    const message = typeof payload.message === 'string' ? payload.message.slice(0, 3000) : '';
    const url = typeof payload.url === 'string' ? payload.url : null;
    if (url) {
      try { const parsed = new URL(url); if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error(); }
      catch { return res.status(400).json({ error: 'url must be HTTP or HTTPS' }); }
    }

    const settings = getGuild(req.params.guildId);
    if (!settings.channelId) return res.status(404).json({ error: 'No destination configured for this server' });
    const channel = await client.channels.fetch(settings.channelId).catch(() => null);
    if (!channel?.isTextBased() || !channel.send) return res.status(404).json({ error: 'Destination channel unavailable' });
    try {
      await channel.send({ embeds: [{ title, description: message || 'A new external event was received.', url: url || undefined, color: 0x7C8CFF }], allowedMentions: { parse: [] } });
      return res.status(202).json({ accepted: true });
    } catch (error) {
      logger.error('Webhook delivery failed', error);
      return res.status(502).json({ error: 'Could not deliver notification' });
    }
  });

  const server = app.listen(config.port, () => logger.info(`Webhook server listening on port ${config.port}`));
  return () => server.close();
}
