import type { Group } from "../db/groups";

/** The raider gate, shared by /register and the plugin's Join: no gate lets everyone in, otherwise the role is needed. */
export function canJoin(group: Pick<Group, "raiderRoleId">, roles: string[]): { ok: true } | { ok: false; roleId: string } {
  if (!group.raiderRoleId || roles.includes(group.raiderRoleId)) return { ok: true };
  return { ok: false, roleId: group.raiderRoleId };
}
