import mongoose, { type ConnectOptions } from "mongoose";
import { models } from "./models";

export class DatabaseSetupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DatabaseSetupError";
  }
}
const defaults: ConnectOptions = {
  serverSelectionTimeoutMS: 10000,
  connectTimeoutMS: 10000,
  maxPoolSize: 10,
  minPoolSize: 0,
  appName: "Splitzy",
  autoCreate: false,
  autoIndex: false,
};
export function requireDatabaseUri(
  env: NodeJS.ProcessEnv = process.env,
): string {
  const uri = env.MONGODB_URI?.trim();
  if (!uri)
    throw new DatabaseSetupError(
      "Set MONGODB_URI in the root .env file before starting Splitzy. Use pnpm dev:demo for the separate local demo.",
    );
  if (!/^mongodb(?:\+srv)?:\/\//.test(uri) || /[<>]/.test(uri))
    throw new DatabaseSetupError(
      "MONGODB_URI must be a complete MongoDB connection string with all placeholders replaced.",
    );
  if (!/^mongodb(?:\+srv)?:\/\/[^/?]+\/[^?/#]+/.test(uri))
    throw new DatabaseSetupError(
      "Include a dedicated database name in MONGODB_URI, for example /splitzy before the query string.",
    );
  try {
    const client = new mongoose.mongo.MongoClient(uri);
    if (["admin", "local", "config"].includes(client.options.dbName ?? ""))
      throw new Error();
  } catch {
    throw new DatabaseSetupError(
      "MONGODB_URI is invalid or selects a reserved database. Check the Atlas-provided URI, database name and URL-encoded credentials.",
    );
  }
  return uri;
}
export function isLocalDatabaseUri(uri: string): boolean {
  if (!uri.startsWith("mongodb://")) return false;
  try {
    const hosts = new mongoose.mongo.MongoClient(uri).options.hosts;
    return (
      hosts.length > 0 &&
      hosts.every((address) =>
        ["127.0.0.1", "localhost", "::1"].includes(
          (address.host ?? "").toLowerCase(),
        ),
      )
    );
  } catch {
    return false;
  }
}
export function databaseErrorMessage(error: unknown): string {
  if (error instanceof DatabaseSetupError) return error.message;
  const e = error as {
    code?: number | string;
    name?: string;
    message?: string;
  };
  if (
    e?.code === 20 ||
    /Transaction numbers are only allowed|does not support.*transactions/i.test(
      e?.message ?? "",
    )
  )
    return "MongoDB must support transactions. Use an Atlas cluster or a local replica set.";
  if (
    e?.code === 18 ||
    /authentication failed|bad auth/i.test(e?.message ?? "")
  )
    return "MongoDB authentication failed. Check the Atlas database username, password and URL encoding in .env.";
  if (
    /ENOTFOUND|querySrv|DNS|ECONNREFUSED|server selection|IP access|timed out/i.test(
      e?.message ?? "",
    ) ||
    e?.name === "MongooseServerSelectionError"
  )
    return "MongoDB is unreachable. Check the cluster hostname, DNS, cluster availability and the backend IP in Atlas Network Access.";
  return "MongoDB connection or initialization failed. Check your connection settings and the database user’s readWrite permissions. No connection string is logged.";
}
type Marker = {
  _id: string;
  application: string;
  schemaVersion: number;
  initializedAt: Date;
};
export async function databaseOwnership(
  connection: mongoose.Connection,
): Promise<"initialized" | "empty"> {
  const db = connection.db;
  if (!db) throw new DatabaseSetupError("MongoDB is not connected.");
  const marker = await db
    .collection<Marker>("splitzy_metadata")
    .findOne({ _id: "application" });
  if (marker?.application === "splitzy" && marker.schemaVersion === 1)
    return "initialized";
  const collections = await db
    .listCollections({}, { nameOnly: true })
    .toArray();
  for (const collection of collections) {
    if (collection.name.startsWith("system.")) continue;
    const existing = await db
      .collection(collection.name)
      .findOne({}, { projection: { _id: 1 }, maxTimeMS: 5000 });
    if (existing)
      throw new DatabaseSetupError(
        "The selected database already contains records and is not initialized by Splitzy. Choose an empty dedicated database. Existing records were left untouched.",
      );
  }
  return "empty";
}
async function initializeOwnership(connection: mongoose.Connection) {
  if ((await databaseOwnership(connection)) === "initialized") return;
  try {
    await connection.db!.collection<Marker>("splitzy_metadata").insertOne({
      _id: "application",
      application: "splitzy",
      schemaVersion: 1,
      initializedAt: new Date(),
    });
  } catch (e) {
    if ((e as { code?: number }).code !== 11000) throw e;
    if ((await databaseOwnership(connection)) !== "initialized") throw e;
  }
}
export async function connect(
  uri: string,
  options: {
    requireFreshDatabase?: boolean;
    connectionOptions?: ConnectOptions;
  } = {},
) {
  requireDatabaseUri({ MONGODB_URI: uri });
  try {
    await mongoose.connect(uri, { ...defaults, ...options.connectionOptions });
    if (options.requireFreshDatabase)
      await initializeOwnership(mongoose.connection);
    // Explicit initialization keeps db:check read-only and makes unique indexes a startup prerequisite.
    for (const model of models) {
      await model.createCollection();
      await model.createIndexes();
    }
  } catch (error) {
    await mongoose.connection.close().catch(() => {});
    throw new DatabaseSetupError(databaseErrorMessage(error));
  }
}
export function databaseReady() {
  return mongoose.connection.readyState === 1;
}
export async function disconnect() {
  await mongoose.connection.close();
}

export async function inspectDatabase(uri: string) {
  requireDatabaseUri({ MONGODB_URI: uri });
  const instance = new mongoose.Mongoose();
  try {
    await instance.connect(uri, defaults);
    const db = instance.connection.db!;
    await db.command({ ping: 1 });
    const ownership = await databaseOwnership(instance.connection);
    const session = await instance.startSession();
    try {
      session.startTransaction({ readConcern: { level: "snapshot" } });
      await db
        .collection("users")
        .findOne({}, { session, projection: { _id: 1 }, maxTimeMS: 5000 });
      await session.abortTransaction();
    } finally {
      if (session.inTransaction()) await session.abortTransaction();
      await session.endSession();
    }
    const missing: string[] = [];
    for (const model of models) {
      const expected = model.schema.indexes();
      if (!expected.length) continue;
      let actual: mongoose.mongo.IndexDescriptionInfo[] = [];
      try {
        actual = await db
          .collection(model.collection.name)
          .listIndexes()
          .toArray();
      } catch (e) {
        if ((e as { code?: number }).code !== 26) throw e;
      }
      for (const [keys, options] of expected) {
        const found = actual.some(
          (index) =>
            JSON.stringify(index.key) === JSON.stringify(keys) &&
            (!options.unique || index.unique === true) &&
            (options.expireAfterSeconds === undefined ||
              options.expireAfterSeconds === index.expireAfterSeconds),
        );
        if (!found)
          missing.push(
            model.collection.name + ":" + Object.keys(keys).join("+"),
          );
      }
    }
    return {
      connection: "ok" as const,
      transactions: "ok" as const,
      initialization: ownership === "initialized" ? "ready" : "pending",
      indexes: {
        status: missing.length
          ? ownership === "empty"
            ? "pending"
            : "missing"
          : "ok",
        missing,
      },
    };
  } catch (error) {
    throw new DatabaseSetupError(databaseErrorMessage(error));
  } finally {
    await instance.disconnect();
  }
}
