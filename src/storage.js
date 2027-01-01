import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.js';

const filePath = path.resolve(config.dataDir, 'guilds.json');
let state = { guilds: {} };
let writeQueue = Promise.resolve();

export async function loadStorage() {
  await mkdir(path.dirname(filePath), { recursive: true });
  try {
    state = JSON.parse(await readFile(filePath, 'utf8'));
    if (!state || typeof state.guilds !== 'object') state = { guilds: {} };
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    await persist();
  }
}

async function persist() {
  const snapshot = JSON.stringify(state, null, 2);
  writeQueue = writeQueue.then(() => writeFile(filePath, snapshot, 'utf8'));
  return writeQueue;
}

function ensureGuild(guildId) {
  state.guilds[guildId] ??= { channelId: null, paused: false, feeds: [] };
  return state.guilds[guildId];
}

export function getAllGuilds() { return structuredClone(state.guilds); }

export function getGuild(guildId) {
  return structuredClone(ensureGuild(guildId));
}

export async function updateGuild(guildId, updater) {
  const guild = ensureGuild(guildId);
  await updater(guild);
  await persist();
  return structuredClone(guild);
}
