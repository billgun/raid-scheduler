const onOff = (name: string, description: string) => ({
  name,
  description,
  type: 3, // STRING
  choices: [
    { name: "on", value: "on" },
    { name: "off", value: "off" },
  ],
});

/** Application-command JSON, PUT to Discord by scripts/register-commands.ts. */
export const COMMANDS = [
  {
    name: "setup",
    description: "Set the announce channel and leader role for this server (needs Manage Server)",
    options: [
      { name: "channel", description: "Channel for raid announcements", type: 7, required: true },
      { name: "leader_role", description: "Role that may confirm and cancel raids", type: 8, required: true },
      { name: "raider_role", description: "Only members with this role can register (optional)", type: 8 },
      {
        name: "any_member",
        description: "Let anyone in the server register, removing the raider role",
        type: 3,
        choices: [{ name: "on", value: "on" }],
      },
    ],
  },
  { name: "register", description: "Join this static (then sign in with Discord in the Raid Scheduler plugin)" },
  {
    name: "notify",
    description: "Choose how you are notified about raids (no options shows your current settings)",
    options: [
      onOff("channel", "Get @mentioned in the channel post"),
      onOff("dm", "Get a DM when a raid is confirmed or cancelled"),
    ],
  },
  {
    name: "announce",
    description: "Leaders: turn the channel post on or off for this server",
    options: [{ ...onOff("post", "Post raids in the announce channel"), required: true }],
  },
  {
    name: "remove",
    description: "Leaders: remove a member from this static and delete their availability",
    options: [{ name: "member", description: "Who to remove", type: 6, required: true }],
  },
  { name: "unregister", description: "Delete your membership and availability" },
];
