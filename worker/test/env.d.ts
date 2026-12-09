import type { D1Migration } from "@cloudflare/vitest-pool-workers";
declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      DISCORD_TOKEN: string;
      DISCORD_PUBLIC_KEY: string;
      DISCORD_APP_ID: string;
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}
export {};
