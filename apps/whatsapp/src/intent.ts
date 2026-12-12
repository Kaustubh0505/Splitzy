type WhatsAppIntent =
  | { kind: "start_group"; suggestedName?: string }
  | { kind: "create_group" | "switch_group"; name: string }
  | {
      kind:
        | "list_groups"
        | "active_group"
        | "invite"
        | "preview"
        | "cancel_group"
        | "menu"
        | "acknowledge"
        | "ledger"
        | "follow_up"
        | "unrelated"
        | "unknown";
    };

export function whatsappIntent(text: string): WhatsAppIntent {
  const phrase = text
    .trim()
    .replace(/[.!?]+$/, "")
    .replace(/\s+/g, " ");
  const request = phrase
    .replace(/^(?:hi|hey|hello)[,!]?\s+/i, "")
    .replace(
      /^(?:(?:i (?:want|need|would like) to|i wanna|i['’]d like to|(?:can|could|would|will) you|(?:can|could|may) (?:i|we)|let['’]s)\s+)?(?:please\s+)?/i,
      "",
    )
    .replace(/\s+(?:for me(?: please)?|please)$/i, "");

  const startGroup =
    /^(?:create|make|start|set up) (?:(?:a|my|another) )?(?:new )?group(?: (?:called|named)(?: (.+))?)?$/i.exec(
      request,
    );
  if (
    /^(?:create|(?:i )?(?:want|need) (?:a )?new group)$/i.test(request) ||
    startGroup
  )
    return { kind: "start_group", suggestedName: startGroup?.[1] };
  if (
    /^(?:create|make|start|set up) (?:(?:a|my|another) )?(?:new )?group (?:and|with|for)\b/i.test(
      request,
    )
  )
    return { kind: "start_group" };

  if (
    /^(?:tell me (?:a joke|a story)|(?:write|create|make|compose) (?:me )?(?:a |an )?(?:poem|story|essay|song|recipe|image|program)\b|(?:create|make|start|set up) (?:a )?(?:new )?(?:whatsapp|telegram|discord) group\b|(?:and )?(?:(?:what|how)(?: is|['’]s) (?:the )?|what about (?:the )?)?weather\b|(?:what is|what's) the capital of\b)/i.test(
      request,
    )
  )
    return { kind: "unrelated" };

  // Keep the explicit CREATE <name> shortcut. Conversational requests enter the name flow.
  const explicitName =
    /^create[ \t]+(?:(?:a[ \t]+)?group[ \t]+)?([^\r\n]+)$/i.exec(
      text.trim(),
    )?.[1];
  if (explicitName) return { kind: "create_group", name: explicitName };

  if (
    /^(?:groups|my groups|(?:list|show|give)(?: me)? (?:all |my )?groups|give me group|what groups am i in)$/i.test(
      request,
    )
  )
    return { kind: "list_groups" };
  if (
    /^(?:group|group name|my group|(?:give|show)(?: me)? (?:my |the )?group name|what(?: is|['’]s) my (?:active |current )?group(?: name)?|which group am i in)$/i.test(
      request,
    )
  )
    return { kind: "active_group" };

  const switchGroup =
    /^(?:switch to (?:the group )?|open (?:the |my )?group )(.+)$/i.exec(
      request,
    );
  if (switchGroup) return { kind: "switch_group", name: switchGroup[1] };

  if (
    /^invite(?: (?:a |my )?friend| (?:a |my )?member| someone)?(?: to (?:this|my|the) group)?$/i.test(
      request,
    )
  )
    return { kind: "invite" };
  if (
    /^(?:show(?: me)? (?:the |my )?(?:expense )?preview|(?:review|show) (?:my |the )?draft)$/i.test(
      request,
    )
  )
    return { kind: "preview" };
  if (
    /^(?:never mind|nevermind|cancel (?:the |my )?group creation|cancel creating (?:the |my )?group)$/i.test(
      request,
    )
  )
    return { kind: "cancel_group" };
  if (
    /^(?:help|menu|hi|hii|hello|hey|hello there|good (?:morning|afternoon|evening)|what can (?:you do|i do)|how (?:can|do) i use splitzy)$/i.test(
      phrase,
    )
  )
    return { kind: "menu" };
  if (/^(?:ok(?:ay)?|thanks|thank you|yes|sure|got it)$/i.test(phrase))
    return { kind: "acknowledge" };

  if (
    /\b(?:expenses?|spend(?:ing)?|spent|payments?|pay(?:ing|er)?|paid|covered|bought|costs?|bills?|budget|owes?|owed|balances?|shares?|split|settlement|settle|ledger|refund|reimburse(?:ment)?|repay(?:ment)?|purchases?|transactions?|dues)\b/i.test(
      request,
    ) ||
    /^(?:add|log|record|enter|change|update|make it)\s+(?:₹\s*|(?:inr|rs\.?|rupees)\s*)?\d/i.test(
      request,
    ) ||
    /^(?:how much (?:was|for) (?:dinner|lunch|breakfast|food|travel|rent)|who contributed)\b/i.test(
      request,
    )
  )
    return { kind: "ledger" };
  if (
    /^(?:and\b|only\b|just\b|actually\b|instead\b|what about\b|how much$|yesterday\b|today\b|(?:last|this) (?:week|month)\b|(?:call|name|make|change) it\b|exclude\b|include\b|[₹\d])/i.test(
      request,
    )
  )
    return { kind: "follow_up" };
  return { kind: "unknown" };
}

export function isPlainReply(text: string) {
  return !/[?\r\n]|^(?:what|why|when|where|who|how|can|could|would|should|please|tell|give|show|find|write|compose|play|generate|make|create|send|recommend|explain|suggest|search|i)\b/i.test(
    text.trim(),
  );
}

export function groupNameReply(
  text: string,
  intent: WhatsAppIntent | undefined,
) {
  const named = /^(?:call|name) (?:it|the group)\s+([^\r\n]+)$/i.exec(
    text.trim(),
  )?.[1];
  return (
    named ??
    (intent?.kind === "unknown" && isPlainReply(text) ? text.trim() : undefined)
  );
}
