import type { Group } from "./db/groups";
import { setDmChannel, type Member } from "./db/members";
import { DiscordError, type DiscordApi } from "./discord/rest";

type RaidText = { startSlot: number; endSlot: number; title?: string | null; dutyName?: string | null };

/** The announcement text. Slots are UTC hour indexes; Discord timestamps are unix seconds. */
export function formatRaid(r: RaidText, kind: "confirmed" | "cancelled" | "reminder" = "confirmed"): string {
  const start = r.startSlot * 3600;
  const end = r.endSlot * 3600;
  const head = { confirmed: "📅 **Raid confirmed**", cancelled: "❌ **Raid cancelled**", reminder: "⏰ **Raid reminder**" }[kind];
  return `${head}${r.dutyName ? ` — ${r.dutyName}` : ""}${r.title ? ` — ${r.title}` : ""}\n<t:${start}:F> → <t:${end}:t> (<t:${start}:R>)`;
}

export type NotifyResult = { messageId: string | null; dmFailed: string[] };

/**
 * Channel post (if the group has it on) then a DM to each member with DMs on.
 *
 * - A channel post error is rethrown, before any DM goes out, so the caller can save nothing.
 * - A DM error only adds the member's display name to `dmFailed`.
 * - Pings use an explicit `allowed_mentions.users` list, never `parse`, so text in a title
 *   or name (`@everyone`, `<@id>`) cannot ping anyone outside that list.
 * - With `existing`, the original message is edited and a reply is posted (cancellation).
 */
export async function notifyRaid(
  discord: DiscordApi,
  db: D1Database,
  group: Group,
  members: Member[],
  content: string,
  existing?: { messageId: string | null },
): Promise<NotifyResult> {
  let messageId: string | null = null;

  if (group.announcePost) {
    const pingIds = members.filter((m) => m.notifyChannel).map((m) => m.discordUserId);
    const mentions = pingIds.map((id) => `<@${id}>`).join(" ");
    const posted = await discord.createMessage(group.announceChannelId, {
      content: mentions ? `${content}\n${mentions}` : content,
      allowed_mentions: { users: pingIds },
    });
    messageId = posted.id;

    if (existing?.messageId) {
      messageId = existing.messageId;
      // The reply above is what notifies people; a failed edit (e.g. the original was deleted) is cosmetic.
      try {
        await discord.editMessage(group.announceChannelId, existing.messageId, content);
      } catch (e) {
        if (!(e instanceof DiscordError)) throw e;
      }
    }
  }

  const dmText = messageId
    ? `${content}\nhttps://discord.com/channels/${group.guildId}/${group.announceChannelId}/${messageId}`
    : content;
  const dmFailed: string[] = [];
  for (const m of members) {
    if (!m.notifyDm) continue;
    try {
      let channelId = m.dmChannelId;
      if (!channelId) {
        channelId = await discord.createDmChannel(m.discordUserId);
        await setDmChannel(db, m.id, channelId); // cache: later DMs are one call
      }
      await discord.createMessage(channelId, { content: dmText, allowed_mentions: { users: [] } });
    } catch (e) {
      if (!(e instanceof DiscordError)) throw e;
      dmFailed.push(m.displayName);
    }
  }
  return { messageId, dmFailed };
}

