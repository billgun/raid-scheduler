import type { Context } from "hono";
import {
  approveLogin, consumeLogin, countPending, countPendingForClient, createLogin, MAX_PENDING_PER_CLIENT, getLoginById, getLoginByState, killIfOutOfAttempts,
  markDead, MAX_PENDING_LOGINS, pruneExpired, reserveAttempt,
} from "../db/logins";
import { bearerToken, createSession, deleteSession, deleteSessionsForUser, getSessionByToken } from "../db/sessions";
import { DiscordError } from "../discord/rest";
import type { Deps } from "../app";
import { formatCode, generateLoginCode, normalizeCode, safeEqual } from "../lib/codes";
import { escapeHtml, htmlPage } from "../lib/html";
import { generateKey, hashKey } from "../lib/keys";
import { apiError, type AppEnv } from "./auth";

type C = Context<AppEnv>;
const nowMs = (deps: Deps) => (deps.now ?? Date.now)();
const origin = (c: C) => new URL(c.req.url).origin;

const invalidLink = () =>
  htmlPage(400, "Sign-in link not valid", "<p>This sign-in link is not valid or has expired. Go back to the plugin and start again.</p>");

/** POST /auth/start → { loginId, url }. Unauthenticated, so pending logins are capped and old rows pruned. */
export async function startLoginHandler(c: C, deps: Deps) {
  const now = nowMs(deps);
  await pruneExpired(c.env.DB, now);
  if ((await countPending(c.env.DB, now)) >= MAX_PENDING_LOGINS) {
    return c.json(apiError("too_many_logins", "Too many sign-ins are in progress. Try again in a few minutes."), 429);
  }
  // Per-client cap, so one caller cannot fill the global cap and lock everyone out. Cloudflare always sets this header.
  const ip = c.req.header("CF-Connecting-IP");
  const clientHash = ip ? await hashKey(ip) : null;
  if (clientHash && (await countPendingForClient(c.env.DB, clientHash, now)) >= MAX_PENDING_PER_CLIENT) {
    return c.json(apiError("too_many_logins", "Too many sign-ins are in progress. Try again in a few minutes."), 429);
  }
  const loginId = generateKey();
  await createLogin(c.env.DB, loginId, generateKey(), now, clientHash);
  return c.json({ loginId, url: `${origin(c)}/auth/login/${loginId}` });
}

/** GET /auth/login/:id → redirect to Discord's consent screen. */
export async function openLoginHandler(c: C, deps: Deps) {
  const login = await getLoginById(c.env.DB, c.req.param("id") ?? "");
  if (!login || login.status !== "pending" || nowMs(deps) >= login.expiresAt) {
    const res = invalidLink();
    return new Response(res.body, { status: 404, headers: res.headers });
  }
  const url = new URL("https://discord.com/oauth2/authorize");
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", c.env.DISCORD_APP_ID);
  url.searchParams.set("scope", "identify guilds");
  url.searchParams.set("state", login.state);
  url.searchParams.set("redirect_uri", `${origin(c)}/auth/callback`);
  url.searchParams.set("prompt", "consent");
  return c.redirect(url.toString(), 302);
}

/** GET /auth/callback: Discord sends the browser back here. Shows the type-back code. */
export async function callbackHandler(c: C, deps: Deps) {
  const state = c.req.query("state") ?? "";
  const login = state ? await getLoginByState(c.env.DB, state) : null;
  if (!login || login.status !== "pending" || nowMs(deps) >= login.expiresAt) return invalidLink();

  if (c.req.query("error")) {
    await markDead(c.env.DB, login.id);
    return htmlPage(400, "Sign-in cancelled", "<p>Sign-in was cancelled. You can close this tab.</p>");
  }
  const code = c.req.query("code");
  if (!code) {
    await markDead(c.env.DB, login.id);
    return invalidLink();
  }
  if (!deps.oauth) {
    console.error("sign-in is not configured: no OAuth client");
    return htmlPage(503, "Sign-in unavailable", "<p>Sign-in is not set up on this server.</p>");
  }

  let user: { id: string; username: string; globalName: string | null };
  let guilds: { id: string; name: string }[];
  try {
    const { accessToken } = await deps.oauth.exchangeCode(code, `${origin(c)}/auth/callback`);
    try {
      user = await deps.oauth.getUser(accessToken);
      guilds = await deps.oauth.getGuilds(accessToken);
    } finally {
      // The token is not needed after this; end the grant even if reading failed.
      await deps.oauth.revoke(accessToken).catch(() => {});
    }
  } catch (e) {
    console.error("sign-in failed at Discord", e instanceof DiscordError ? e.status : "error"); // status only, never bodies
    await markDead(c.env.DB, login.id);
    return htmlPage(502, "Sign-in failed", "<p>Discord did not complete the sign-in. Go back to the plugin and try again.</p>");
  }

  // Learn the names of servers that already have a group (never creates one).
  if (guilds.length > 0) {
    await c.env.DB.batch(guilds.map((g) => c.env.DB.prepare("UPDATE groups SET name = ? WHERE guild_id = ?").bind(g.name, g.id)));
  }

  const plain = generateLoginCode();
  const approved = await approveLogin(c.env.DB, login.id, {
    codeHash: await hashKey(plain),
    discordUserId: user.id,
    displayName: user.globalName ?? user.username,
    guildsJson: JSON.stringify(guilds),
  });
  if (!approved) return invalidLink(); // a second callback raced this one

  return htmlPage(
    200,
    "Signed in with Discord",
    `<p>Your code:</p><p class="code">${escapeHtml(formatCode(plain))}</p>` +
      `<p>Type this into the Raid Scheduler plugin in your game. It works once and expires in 10 minutes. ` +
      `<strong>Never share it with anyone</strong>, including anyone who sent you this link.</p>`,
  );
}

/** POST /auth/exchange { loginId, code } → { token, displayName }. */
export async function exchangeHandler(c: C, deps: Deps) {
  const body = (await c.req.json().catch(() => null)) as { loginId?: unknown; code?: unknown } | null;
  if (!body || typeof body !== "object" || typeof body.loginId !== "string" || typeof body.code !== "string") {
    return c.json(apiError("invalid_body", "Send loginId and code."), 400);
  }
  const expired = () => c.json(apiError("login_expired", "This sign-in has expired. Start again."), 410);
  const now = nowMs(deps);

  const login = await getLoginById(c.env.DB, body.loginId);
  if (!login || login.status !== "approved" || !login.codeHash) return expired();
  if (!(await reserveAttempt(c.env.DB, login.id, now))) return expired();

  const typed = await hashKey(normalizeCode(body.code));
  if (!safeEqual(typed, login.codeHash)) {
    if (await killIfOutOfAttempts(c.env.DB, login.id)) return expired();
    return c.json(apiError("invalid_code", "That code is wrong. Check it and try again."), 400);
  }

  if (!(await consumeLogin(c.env.DB, login.id))) return expired();
  const token = generateKey();
  await createSession(
    c.env.DB,
    token,
    { discordUserId: login.discordUserId!, displayName: login.displayName!, guildsJson: login.guildsJson ?? "[]" },
    now,
  );
  return c.json({ token, displayName: login.displayName });
}

/** POST /auth/signout: ends this session. */
export async function signOutHandler(c: C, deps: Deps) {
  const token = bearerToken(c.req.header("Authorization"));
  const session = token ? await getSessionByToken(c.env.DB, token, nowMs(deps)) : null;
  if (!session) return c.json(apiError("unauthorized", "Not signed in."), 401);
  await deleteSession(c.env.DB, session.id);
  return c.json({ ok: true });
}

/** POST /auth/signout-all: ends every session of this Discord user, on every device. */
export async function signOutAllHandler(c: C, deps: Deps) {
  const token = bearerToken(c.req.header("Authorization"));
  const session = token ? await getSessionByToken(c.env.DB, token, nowMs(deps)) : null;
  if (!session) return c.json(apiError("unauthorized", "Not signed in."), 401);
  return c.json({ ok: true, signedOut: await deleteSessionsForUser(c.env.DB, session.discordUserId) });
}
