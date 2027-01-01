const levels = { error: 0, warn: 1, info: 2, debug: 3 };
const active = levels[process.env.LOG_LEVEL?.toLowerCase()] ?? levels.info;

function write(level, message, detail) {
  if (levels[level] > active) return;
  const suffix = detail instanceof Error
    ? ` | ${detail.stack || detail.message}`
    : detail === undefined ? '' : ` | ${JSON.stringify(detail)}`;
  const line = `[${new Date().toISOString()}] [${level.toUpperCase()}] ${message}${suffix}`;
  (level === 'error' ? console.error : level === 'warn' ? console.warn : console.log)(line);
}

export const logger = Object.fromEntries(
  Object.keys(levels).map((level) => [level, (message, detail) => write(level, message, detail)])
);
