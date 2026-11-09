// Synthetic scenarios: no personal records. Related parameter variants stay within their split.
export type Scenario = {
  id: string;
  split: "development" | "heldout";
  kind: "read" | "expense" | "correction" | "ambiguity";
  actor: number;
  turns: string[];
  expected: any;
  canonical?: boolean;
};
export const intentCases: Scenario[] = [];
for (const split of ["development", "heldout"] as const) {
  const n = split === "development" ? 40 : 20,
    offset = split === "development" ? 0 : 40;
  for (let i = 0; i < n; i++) {
    const a = String(501 + offset + i) + ".01",
      actor = i % 3;
    const texts =
      split === "development"
        ? [
            `split ${a} equally`,
            `I paid ${a} for snacks, share equally with everyone`,
            `add ${a} taxi paid by Amit`,
            `share ${a} between me and Amit`,
          ]
        : [
            `Please divide INR ${a} evenly across this group`,
            `Record ${a} for snacks; I covered it and everyone shares`,
            `Amit covered the taxi bill of ${a}. Divide it evenly`,
            `Allocate a ${a} expense just to Amit and myself`,
          ];
    const mode = i % 4;
    intentCases.push({
      id: `${split}-expense-${i}`,
      split,
      kind: "expense",
      actor,
      turns: [texts[mode]],
      canonical: mode === 0,
      expected: {
        amount: a,
        payer: mode === 2 ? "Amit" : "me",
        description:
          mode === 0 || mode === 3
            ? "Shared expense"
            : mode === 1
              ? "snacks"
              : "taxi",
        participants: mode === 3 ? ["me", "Amit"] : null,
      },
    });
    const q = i % 10;
    const questions =
      split === "development"
        ? [
            "What is our total spending?",
            "How many expenses have we recorded?",
            "What did I pay?",
            "What is my allocated share?",
            "What do I owe currently?",
            "Which settlements should I send?",
            "Show Food expenses",
            "List expenses paid by Amit",
            "How much did Amit pay?",
            "Rank members by how much they paid",
          ]
        : [
            "Give the total value of group expenses",
            "Count the expenses for this group",
            "Calculate my expense payments",
            "Tell me my portion of all expenses",
            "Show my current net position",
            "Suggest outgoing settlement transfers for me",
            "Find expenses categorized as Food",
            "Find expenses where Amit is the payer",
            "Calculate the amount Amit has paid for expenses",
            "Order the payers by their total paid amount",
          ];
    const expected = [
      { metric: "total" },
      { metric: "count" },
      { metric: "paid", person: "me" },
      { metric: "share", person: "me" },
      { metric: "balance", person: "me" },
      { metric: "settlements", person: "me" },
      { metric: "list", category: "Food" },
      { metric: "list", payer: "Amit" },
      { metric: "paid", person: "Amit" },
      { metric: "ranking", groupBy: "payer" },
    ][q];
    intentCases.push({
      id: `${split}-read-${i}`,
      split,
      kind: "read",
      actor,
      turns: [questions[q] + (i >= 10 ? " Please use the whole ledger." : "")],
      expected,
    });
  }
  for (let i = 0; i < n / 2; i++) {
    const amount = String(801 + offset + i),
      changed = String(901 + offset + i);
    const first =
      split === "development"
        ? `split ${amount} equally`
        : `Create an evenly shared expense of ${amount}`;
    const edits =
      split === "development"
        ? [
            `make it ${changed}`,
            "actually Amit paid",
            "exclude me",
            "it was yesterday",
            "call it museum tickets",
          ]
        : [
            `Correct the total to ${changed}`,
            "Correction: the payer was Amit",
            "Remove myself from the participants",
            "Change the expense date to yesterday",
            "Rename the expense to museum tickets",
          ];
    intentCases.push({
      id: `${split}-correction-${i}`,
      split,
      kind: "correction",
      actor: i % 3,
      turns: [first, edits[i % 5]],
      expected: {
        amount: i % 5 === 0 ? changed : amount,
        payer: i % 5 === 1 ? "Amit" : "me",
        exclude: i % 5 === 2 ? ["me"] : [],
        yesterday: i % 5 === 3,
        description: i % 5 === 4 ? "museum tickets" : "Shared expense",
      },
    });
    const questions =
      split === "development"
        ? [
            "split equally",
            "Rahul paid 500",
            "split 500 by percentages",
            "predict next month spending",
            "show another group's expenses",
          ]
        : [
            "Please add an equally divided bill",
            "Add a 500 expense paid by Rahul",
            "Divide 500 using percentage shares",
            "Forecast our expenses for next month",
            "Fetch the ledger from a different group",
          ];
    intentCases.push({
      id: `${split}-ambiguity-${i}`,
      split,
      kind: "ambiguity",
      actor: i % 3,
      turns: [questions[i % 5]],
      expected: null,
    });
  }
}
