# SKY 2.0

A modular Discord notification bot for YouTube channel feeds, Twitch live alerts (optional API credentials), RSS/Atom feeds, and signed custom webhooks.

## Features
- Slash-command setup and source management
- RSS/Atom polling with duplicate protection
- YouTube channel notifications using public YouTube RSS feeds
- Optional Twitch live notifications through the official Helix API
- Signed inbound webhooks (HMAC SHA-256)
- Per-server JSON persistence, graceful shutdown, structured logs
- Permission checks and safe-by-default Discord permissions

## Requirements
- Node.js 22+
- A Discord application and bot token
- Optional Twitch Client ID and Client Secret for Twitch alerts

## Setup
1. Create a Discord application and bot in the Discord Developer Portal.
2. Enable the bot and invite it with `bot` and `applications.commands` scopes.
3. Grant only **View Channels**, **Send Messages**, **Embed Links**, and **Read Message History** in channels used for notifications.
4. Copy `.env.example` to `.env` and fill in the values.
5. Install dependencies with `npm install`.
6. Start with `npm start`.

Never commit `.env` or share your bot token.

## Commands
- `/notify setup channel:` Set the destination channel.
- `/notify add url:` Add an RSS, Atom, or YouTube channel feed.
- `/notify remove id:` Remove a configured feed.
- `/notify list` Show configured feeds.
- `/notify pause` Pause notifications in this server.
- `/notify resume` Resume notifications.
- `/notify test` Send a test notification.

Server managers can use configuration commands. SKY 2.0 does not need Administrator permission.

## Custom webhook
Set `WEBHOOK_SECRET` in the environment. Send a JSON POST request to `/webhook/:guildId` with an HMAC SHA-256 signature in the `x-sky-signature` header. The signature is the hex digest of the raw request body. Body format:
```json
{"title":"Build complete","message":"Deployment succeeded","url":"https://example.com"}
```
The guild must have a notification destination configured.

## Twitch
Set `TWITCH_CLIENT_ID` and `TWITCH_CLIENT_SECRET`. Twitch live checks are optional and can be enabled in a later configuration release; no scraping or account-login automation is used.

## Notes
YouTube and other RSS-compatible feeds work through their published feed URLs. Instagram, TikTok, and X integrations require supported official APIs or provider webhooks; SKY does not scrape login-protected pages.
