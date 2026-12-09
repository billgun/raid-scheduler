export type Env = {
  DB: D1Database;
  DISCORD_TOKEN: string;
  DISCORD_PUBLIC_KEY: string;
  DISCORD_APP_ID: string;
  /** OAuth2 client secret (Developer Portal → OAuth2). Set with `wrangler secret put`; never logged. */
  DISCORD_CLIENT_SECRET: string;
};
