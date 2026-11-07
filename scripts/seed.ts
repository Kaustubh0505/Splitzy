import "dotenv/config";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { pathToFileURL } from "node:url";
import {
  connect,
  requireDatabaseUri,
  isLocalDatabaseUri,
  DatabaseSetupError,
  databaseErrorMessage,
  UserModel,
  GroupModel,
  createGroup,
  createExpense,
  invite,
  acceptInvite,
} from "../packages/application/src/index";
export async function seed() {
  if (
    process.env.NODE_ENV === "production" ||
    !["127.0.0.1", "localhost", "::1"].includes(mongoose.connection.host)
  )
    throw new Error(
      "Synthetic seeding is restricted to a local development database. Use pnpm dev:demo.",
    );
  const people = [];
  for (const [name, email] of [
    ["Kaustubh", "kaustubh@splitzy.demo"],
    ["Rahul", "rahul@splitzy.demo"],
    ["Amit", "amit@splitzy.demo"],
    ["Pratik", "pratik@splitzy.demo"],
  ]) {
    let u = await UserModel.findOne({ email });
    if (!u)
      u = await UserModel.create({
        name,
        email,
        passwordHash: await bcrypt.hash("SplitzyDemo123!", 12),
      });
    people.push(String(u._id));
  }
  const [me, rahul, amit, pratik] = people;
  const g = await createGroup(
    me,
    {
      name: "Goa getaway",
      description: "Good company. Shared expenses.",
      kind: "Trip",
    },
    "seed-goa-create",
  );
  await GroupModel.updateOne({ _id: g.id }, { $set: { demo: true } });
  for (const person of people.slice(1)) {
    const i = await invite(me, g.id, "seed-invite-" + person);
    await acceptInvite(person, i.token, "seed-accept-" + person);
  }
  const entries = [
    ["Seafood dinner", 480000, rahul, "2026-11-07", "Food"],
    ["Airport transfer", 160000, me, "2026-11-07", "Travel"],
    ["Beachside stay", 1080000, me, "2026-11-06", "Stay"],
    ["Breakfast & coffee", 125000, amit, "2026-11-06", "Food"],
    ["Train to Goa", 640000, pratik, "2026-11-05", "Travel"],
  ] as const;
  for (const [description, amount, paidBy, date, category] of entries)
    await createExpense(
      me,
      g.id,
      {
        description,
        amount,
        paidBy,
        date,
        category,
        currency: "INR",
        parts: [
          {
            label: description,
            amount,
            splitType: "EQUAL",
            participants: people,
          },
        ],
      },
      "seed-expense-" + description,
    );
  const home = await createGroup(
    me,
    {
      name: "Home together",
      description: "The everyday things, shared.",
      kind: "Home",
    },
    "seed-home-create",
  );
  await GroupModel.updateOne({ _id: home.id }, { $set: { demo: true } });
  console.log(
    "Synthetic demo data ready. Sign in: kaustubh@splitzy.demo / SplitzyDemo123!",
  );
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const uri = requireDatabaseUri();
    if (!isLocalDatabaseUri(uri))
      throw new DatabaseSetupError(
        "Synthetic seeding is restricted to a local development database. Use pnpm dev:demo.",
      );
    await connect(uri);
    await seed();
  } catch (error) {
    console.error(databaseErrorMessage(error));
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}
