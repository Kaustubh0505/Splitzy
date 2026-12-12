export type ReplyButton = { id: string; text: string };

const commands = {
  new: "NEW",
  link: "LINK",
  create: "CREATE",
  "cancel-create": "CANCEL_CREATE",
  groups: "GROUPS",
  preview: "PREVIEW",
} as const;

export function commandButton(
  command: keyof typeof commands,
  text: string,
): ReplyButton {
  return { id: "splitzy:" + command, text };
}

export function readReplyButton(id: string) {
  const [, action, reference] =
    /^splitzy:([a-z-]+)(?::([a-f0-9]+))?$/.exec(id) ?? [];
  if (!reference && action && Object.hasOwn(commands, action))
    return { command: commands[action as keyof typeof commands] };
  if (action === "group" && reference?.length === 24)
    return { command: "GROUP", groupId: reference };
  if (action === "invite" && reference?.length === 24)
    return { command: "INVITE", groupId: reference };
  if ((action === "join" || action === "decline") && reference?.length === 64)
    return {
      command: action === "join" ? "JOIN" : "CANCEL",
      inviteHash: reference,
    };
  if ((action === "save" || action === "cancel") && reference?.length === 32)
    return {
      command: action === "save" ? "SAVE" : "CANCEL",
      previewRef: reference,
    };
}
