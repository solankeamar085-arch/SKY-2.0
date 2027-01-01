import asyncio
import hashlib
import hmac
import json
import logging
import os
import re
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional
from urllib.parse import urlparse

import discord
import feedparser
from aiohttp import web
from discord import app_commands
from discord.ext import commands, tasks
from dotenv import load_dotenv

load_dotenv()
TOKEN = os.getenv("DISCORD_TOKEN", "").strip()
CLIENT_ID = os.getenv("CLIENT_ID", "").strip()
PORT = int(os.getenv("PORT", "3000"))
POLL_INTERVAL = max(60, int(os.getenv("POLL_INTERVAL_SECONDS", "120")))
DATA_DIR = Path(os.getenv("DATA_DIR", "./data"))
DATA_FILE = DATA_DIR / "guilds.json"
WEBHOOK_SECRET = os.getenv("WEBHOOK_SECRET", "")

logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO").upper(),
                    format="%(asctime)s | %(levelname)s | %(name)s | %(message)s")
log = logging.getLogger("sky")
intents = discord.Intents.none()
intents.guilds = True
bot = commands.Bot(command_prefix="!", intents=intents)
notify = app_commands.Group(name="notify", description="Manage SKY 2.0 server notifications")
storage_lock = asyncio.Lock()
guild_data = {"guilds": {}}
poll_lock = set()


def valid_feed_url(value: str) -> str:
    parsed = urlparse(value.strip())
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("Only valid HTTP and HTTPS feed URLs are supported.")
    if parsed.username or parsed.password:
        raise ValueError("Feed URLs must not contain embedded credentials.")
    return value.strip()


def read_feed_sync(url: str) -> dict:
    parsed = feedparser.parse(url)
    if getattr(parsed, "bozo", False) and not parsed.entries:
        raise ValueError("The feed could not be read. Check that the public feed URL is valid.")
    items = []
    for entry in parsed.entries[:20]:
        item_id = str(entry.get("id") or entry.get("guid") or entry.get("link") or entry.get("title") or "")
        if not item_id:
            continue
        content = entry.get("summary", "")
        if isinstance(content, list):
            content = " ".join(str(part.get("value", "")) for part in content)
        items.append({
            "id": item_id,
            "title": str(entry.get("title") or "New update")[:250],
            "link": str(entry.get("link") or url),
            "content": re.sub(r"<[^>]*>", " ", str(content))[:900],
            "date": entry.get("published") or entry.get("updated"),
        })
    return {"title": str(parsed.feed.get("title") or url)[:200], "url": url, "items": items}


async def read_feed(url: str) -> dict:
    return await asyncio.to_thread(read_feed_sync, valid_feed_url(url))


async def save_storage() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    temporary = DATA_FILE.with_suffix(".tmp")
    temporary.write_text(json.dumps(guild_data, indent=2), encoding="utf-8")
    temporary.replace(DATA_FILE)


async def load_storage() -> None:
    global guild_data
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    if DATA_FILE.exists():
        try:
            loaded = json.loads(DATA_FILE.read_text(encoding="utf-8"))
            if isinstance(loaded, dict) and isinstance(loaded.get("guilds"), dict):
                guild_data = loaded
        except (OSError, json.JSONDecodeError):
            log.exception("Could not load storage; starting with empty data.")
    else:
        await save_storage()


def get_guild(guild_id: int) -> dict:
    return guild_data["guilds"].setdefault(
        str(guild_id), {"channel_id": None, "paused": False, "feeds": []}
    )


async def update_guild(guild_id: int, callback) -> dict:
    async with storage_lock:
        guild = get_guild(guild_id)
        callback(guild)
        await save_storage()
        return json.loads(json.dumps(guild))


def safe_embed(title: str, description: str, url: Optional[str] = None) -> discord.Embed:
    embed = discord.Embed(
        title=(title or "New update")[:256],
        description=(description or "A new item has been published.")[:4096],
        color=discord.Color.from_rgb(124, 140, 255),
        url=url if url and urlparse(url).scheme in ("http", "https") else None,
        timestamp=datetime.now(timezone.utc),
    )
    embed.set_footer(text="SKY 2.0")
    return embed


async def poll_guild(guild_id: int) -> None:
    key = str(guild_id)
    if key in poll_lock:
        return
    poll_lock.add(key)
    try:
        settings = json.loads(json.dumps(get_guild(guild_id)))
        if settings["paused"] or not settings["channel_id"] or not settings["feeds"]:
            return
        channel = bot.get_channel(int(settings["channel_id"]))
        if channel is None:
            try:
                channel = await bot.fetch_channel(int(settings["channel_id"]))
            except (discord.NotFound, discord.Forbidden, discord.HTTPException):
                log.warning("Notification channel unavailable for guild %s", key)
                return
        if not hasattr(channel, "send"):
            return
        for feed in settings["feeds"]:
            try:
                result = await read_feed(feed["url"])
                known = set(feed.get("seen", []))
                fresh = [item for item in result["items"] if item["id"] not in known][-5:]
                for item in fresh:
                    embed = safe_embed(item["title"], item["content"], item["link"])
                    embed.set_footer(text=f"SKY 2.0 • {result['title'][:180]}")
                    await channel.send(embed=embed, allowed_mentions=discord.AllowedMentions.none())
                    known.add(item["id"])
                if fresh:
                    def update(guild):
                        target = next((entry for entry in guild["feeds"] if entry["id"] == feed["id"]), None)
                        if target is not None:
                            target["seen"] = list(known)[-100:]
                    await update_guild(guild_id, update)
            except Exception:
                log.exception("Feed poll failed for %s", feed.get("url", "unknown"))
    finally:
        poll_lock.discard(key)


@tasks.loop(seconds=POLL_INTERVAL)
async def feed_poller():
    for guild_id in list(guild_data["guilds"].keys()):
        await poll_guild(int(guild_id))


@feed_poller.before_loop
async def before_feed_poller():
    await bot.wait_until_ready()


@notify.command(name="setup", description="Set the notification destination channel")
@app_commands.describe(channel="Text channel where alerts should be posted")
@app_commands.default_permissions(manage_guild=True)
async def notify_setup(interaction: discord.Interaction, channel: discord.TextChannel):
    await update_guild(interaction.guild_id, lambda guild: guild.update(channel_id=channel.id))
    await interaction.response.send_message(f"Notification destination saved: {channel.mention}.", ephemeral=True)


@notify.command(name="add", description="Add an RSS, Atom or YouTube feed")
@app_commands.describe(url="Public RSS, Atom or YouTube feed URL")
@app_commands.default_permissions(manage_guild=True)
async def notify_add(interaction: discord.Interaction, url: str):
    await interaction.response.defer(ephemeral=True)
    try:
        url = valid_feed_url(url)
        result = await read_feed(url)
        feed_id = uuid.uuid4().hex[:8]
        def add(guild):
            if any(entry["url"] == url for entry in guild["feeds"]):
                raise ValueError("This feed is already configured.")
            guild["feeds"].append({
                "id": feed_id, "url": url, "name": result["title"],
                "seen": [item["id"] for item in result["items"]][-100:],
            })
        await update_guild(interaction.guild_id, add)
        await interaction.followup.send(
            f"Added **{discord.utils.escape_markdown(result['title'])}** (ID: {feed_id}). New posts from now on will be announced.",
            ephemeral=True,
        )
    except Exception as exc:
        await interaction.followup.send(f"Could not add feed: {str(exc)[:500]}", ephemeral=True)


@notify.command(name="remove", description="Remove a configured feed")
@app_commands.describe(feed_id="Feed ID shown by /notify list")
@app_commands.default_permissions(manage_guild=True)
async def notify_remove(interaction: discord.Interaction, feed_id: str):
    removed = False
    def remove(guild):
        nonlocal removed
        old = len(guild["feeds"])
        guild["feeds"] = [feed for feed in guild["feeds"] if feed["id"] != feed_id]
        removed = len(guild["feeds"]) != old
    await update_guild(interaction.guild_id, remove)
    await interaction.response.send_message(
        "Feed removed." if removed else "No feed found with that ID.", ephemeral=True
    )


@notify.command(name="list", description="List configured notification feeds")
@app_commands.default_permissions(manage_guild=True)
async def notify_list(interaction: discord.Interaction):
    guild = get_guild(interaction.guild_id)
    lines = [
        f"• {feed['id']} — **{discord.utils.escape_markdown(feed['name'])}**\n{feed['url']}"
        for feed in guild["feeds"]
    ]
    destination = f"<#{guild['channel_id']}>" if guild["channel_id"] else "Not set"
    message = f"**Destination:** {destination}\n**Status:** {'Paused' if guild['paused'] else 'Active'}\n\n"
    message += "\n".join(lines) if lines else "No feeds configured yet."
    await interaction.response.send_message(message[:1900], ephemeral=True)


@notify.command(name="pause", description="Pause notifications in this server")
@app_commands.default_permissions(manage_guild=True)
async def notify_pause(interaction: discord.Interaction):
    await update_guild(interaction.guild_id, lambda guild: guild.update(paused=True))
    await interaction.response.send_message("Notifications paused.", ephemeral=True)


@notify.command(name="resume", description="Resume notifications in this server")
@app_commands.default_permissions(manage_guild=True)
async def notify_resume(interaction: discord.Interaction):
    await update_guild(interaction.guild_id, lambda guild: guild.update(paused=False))
    await interaction.response.send_message("Notifications resumed.", ephemeral=True)


@notify.command(name="test", description="Send a test notification")
@app_commands.default_permissions(manage_guild=True)
async def notify_test(interaction: discord.Interaction):
    guild = get_guild(interaction.guild_id)
    if not guild["channel_id"]:
        await interaction.response.send_message("Set a destination first with /notify setup.", ephemeral=True)
        return
    try:
        channel = bot.get_channel(int(guild["channel_id"])) or await bot.fetch_channel(int(guild["channel_id"]))
        await channel.send("SKY 2.0 test notification — your destination is working.",
                           allowed_mentions=discord.AllowedMentions.none())
        await interaction.response.send_message("Test notification sent.", ephemeral=True)
    except (discord.NotFound, discord.Forbidden, discord.HTTPException):
        await interaction.response.send_message("The saved destination is unavailable or the bot lacks permission.", ephemeral=True)


bot.tree.add_command(notify)


async def webhook_handler(request: web.Request) -> web.Response:
    if not WEBHOOK_SECRET:
        return web.json_response({"error": "Webhook endpoint disabled"}, status=404)
    raw = await request.read()
    supplied = request.headers.get("x-sky-signature", "")
    expected = hmac.new(WEBHOOK_SECRET.encode(), raw, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(supplied.lower(), expected):
        return web.json_response({"error": "Invalid signature"}, status=401)
    try:
        payload = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return web.json_response({"error": "Invalid JSON"}, status=400)
    title = payload.get("title") if isinstance(payload.get("title"), str) else "External update"
    message = payload.get("message") if isinstance(payload.get("message"), str) else ""
    url = payload.get("url") if isinstance(payload.get("url"), str) else None
    if url and urlparse(url).scheme not in ("http", "https"):
        return web.json_response({"error": "url must be HTTP or HTTPS"}, status=400)
    settings = get_guild(int(request.match_info["guild_id"]))
    if not settings["channel_id"]:
        return web.json_response({"error": "No destination configured for this server"}, status=404)
    try:
        channel = bot.get_channel(int(settings["channel_id"])) or await bot.fetch_channel(int(settings["channel_id"]))
        await channel.send(embed=safe_embed(title[:240], message[:3000], url),
                           allowed_mentions=discord.AllowedMentions.none())
        return web.json_response({"accepted": True}, status=202)
    except (discord.NotFound, discord.Forbidden, discord.HTTPException):
        return web.json_response({"error": "Could not deliver notification"}, status=502)


async def start_webhook_server():
    if not WEBHOOK_SECRET:
        log.info("Inbound webhooks disabled: WEBHOOK_SECRET is not configured.")
        return None
    app = web.Application(client_max_size=32 * 1024)
    app.router.add_post("/webhook/{guild_id}", webhook_handler)
    runner = web.AppRunner(app)
    await runner.setup()
    await web.TCPSite(runner, "0.0.0.0", PORT).start()
    log.info("Webhook server listening on port %s", PORT)
    return runner


@bot.event
async def on_ready():
    log.info("Logged in as %s", bot.user)
    try:
        synced = await bot.tree.sync()
        log.info("Synced %s global slash commands.", len(synced))
    except discord.HTTPException:
        log.exception("Could not sync slash commands.")
    if not feed_poller.is_running():
        feed_poller.start()


async def main():
    if not TOKEN:
        raise RuntimeError("DISCORD_TOKEN is missing from the hosting environment.")
    await load_storage()
    runner = await start_webhook_server()
    try:
        async with bot:
            await bot.start(TOKEN)
    finally:
        if runner:
            await runner.cleanup()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        log.info("SKY 2.0 stopped.")
