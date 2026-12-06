import dotenv from 'dotenv';

dotenv.config();

export function loadConfig(overrides = {}) {
  const stunUrlsRaw = overrides.stunUrls ?? process.env.STUN_URLS ?? 'stun:stun.l.google.com:19302';
  const stunUrls = Array.isArray(stunUrlsRaw)
    ? stunUrlsRaw
    : stunUrlsRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

  const turnUrl = overrides.turnUrl ?? process.env.TURN_URL ?? '';
  const turnUsername = overrides.turnUsername ?? process.env.TURN_USERNAME ?? '';
  const turnCredential = overrides.turnCredential ?? process.env.TURN_CREDENTIAL ?? '';

  const iceServers = [];
  if (stunUrls.length > 0) {
    iceServers.push({ urls: stunUrls });
  }
  if (turnUrl) {
    const turnEntry = { urls: turnUrl };
    if (turnUsername) turnEntry.username = turnUsername;
    if (turnCredential) turnEntry.credential = turnCredential;
    iceServers.push(turnEntry);
  }

  return {
    port: Number(overrides.port ?? process.env.PORT ?? 3000),
    jwtSecret: overrides.jwtSecret ?? process.env.JWT_SECRET ?? 'dev-insecure-secret-change-me',
    dbPath: overrides.dbPath ?? process.env.DB_PATH ?? './data/videocall.sqlite',
    corsOrigin: overrides.corsOrigin ?? process.env.CORS_ORIGIN ?? '*',
    callRingTimeoutMs: Number(overrides.callRingTimeoutMs ?? process.env.CALL_RING_TIMEOUT_MS ?? 35000),
    iceServers,
  };
}
