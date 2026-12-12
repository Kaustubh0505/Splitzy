import { describe, expect, it } from "vitest";
import { groupNameReply, whatsappIntent } from "../apps/whatsapp/src/intent";

describe("WhatsApp text routing", () => {
  it.each([
    "I want to make a new group",
    "Hey, could you please set up a new group for me?",
    "I’d like to start another group",
    "Create a group!",
    "Make a group with my roommates",
    "Can I create a group?",
    "I need a new group",
  ])("opens the group name prompt for %s", (text) => {
    expect(whatsappIntent(text).kind).toBe("start_group");
  });

  it("distinguishes a suggested name from the explicit CREATE shortcut", () => {
    expect(whatsappIntent("Can you make a new group called Goa Trip?")).toEqual(
      {
        kind: "start_group",
        suggestedName: "Goa Trip",
      },
    );
    expect(whatsappIntent("CREATE Goa Trip")).toEqual({
      kind: "create_group",
      name: "Goa Trip",
    });
    expect(whatsappIntent("CREATE group Goa Trip")).toEqual({
      kind: "create_group",
      name: "Goa Trip",
    });
  });

  it.each([
    ["Can you show me my groups?", "list_groups"],
    ["Which group am I in?", "active_group"],
    ["Could you switch to the group Goa Trip?", "switch_group"],
    ["I want to invite a friend", "invite"],
    ["Show my expense preview", "preview"],
    ["How much did Rahul pay yesterday?", "ledger"],
    ["Only yesterday", "follow_up"],
    ["Tell me a joke about splitting bills", "unrelated"],
    ["Can you create a WhatsApp group?", "unrelated"],
    ["Who invented the telephone?", "unknown"],
    ["I don't want to make a new group", "unknown"],
  ])("routes %s as %s", (text, kind) => {
    expect(whatsappIntent(text).kind).toBe(kind);
  });

  it.each([
    "What's the weather?",
    "Who invented the telephone",
    "List expenses",
    "make it 600",
    "recommend a good movie",
    "Yes",
  ])("does not use %s as a group name while setup is open", (text) =>
    expect(groupNameReply(text, whatsappIntent(text))).toBeUndefined(),
  );
});
