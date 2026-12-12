import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomUUID,
} from "node:crypto";
import {
  BufferJSON,
  initAuthCreds,
  proto,
  type AuthenticationState,
} from "@whiskeysockets/baileys";
import mongoose, { type mongo } from "mongoose";

export const whatsappListenerLeaseMs = 30_000;
const leaseId = "listener";
const credentialsId = "credentials";
type Lease = { _id: string; owner: string; expiresAt: Date };
type AuthRecord = { _id: string; sealed: string };

export function whatsappMongoAuth(db: mongo.Db, key: Buffer) {
  const leases = db.collection<Lease>("whatsapp_listener_leases");
  const records = db.collection<AuthRecord>("whatsapp_credentials");
  const owner = randomUUID();

  function encrypt(id: string, data: unknown) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, nonce);
    cipher.setAAD(Buffer.from(id));
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify(data, BufferJSON.replacer)),
      cipher.final(),
    ]);
    return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]).toString(
      "base64",
    );
  }

  function decrypt({ _id, sealed }: AuthRecord) {
    const data = Buffer.from(sealed, "base64");
    const decipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
    decipher.setAAD(Buffer.from(_id));
    decipher.setAuthTag(data.subarray(12, 28));
    return JSON.parse(
      Buffer.concat([
        decipher.update(data.subarray(28)),
        decipher.final(),
      ]).toString("utf8"),
      BufferJSON.reviver,
    );
  }

  async function writeActive(
    write: (session: mongo.ClientSession) => Promise<unknown>,
  ) {
    await mongoose.connection.transaction(async (session) => {
      const held = await leases.updateOne(
        { _id: leaseId, owner, expiresAt: { $gt: new Date() } },
        { $set: { expiresAt: new Date(Date.now() + whatsappListenerLeaseMs) } },
        { session },
      );
      if (!held.matchedCount)
        throw Error("WhatsApp no longer owns the listener lease.");
      await write(session);
    });
  }

  const signalId = (type: string, id: string) =>
    createHash("sha256")
      .update(JSON.stringify([type, id]))
      .digest("hex");

  return {
    async acquire() {
      const now = new Date();
      try {
        await leases.updateOne(
          { _id: leaseId, $or: [{ owner }, { expiresAt: { $lte: now } }] },
          {
            $set: {
              owner,
              expiresAt: new Date(+now + whatsappListenerLeaseMs),
            },
          },
          { upsert: true },
        );
        return true;
      } catch (error) {
        if ((error as { code?: number }).code === 11000) return false;
        throw error;
      }
    },
    async release() {
      await leases.deleteOne({ _id: leaseId, owner });
    },
    async clear() {
      await writeActive((session) => records.deleteMany({}, { session }));
    },
    async load() {
      const stored = await records.findOne({ _id: credentialsId });
      const state: AuthenticationState = {
        creds: stored ? decrypt(stored) : initAuthCreds(),
        keys: {
          async get(type, ids) {
            const names = ids.map((id) => signalId(type, id));
            const found = await records.find({ _id: { $in: names } }).toArray();
            const seen = new Map(
              found.map((record) => [record._id, decrypt(record)]),
            );
            return Object.fromEntries(
              ids.flatMap((id, index) => {
                const data = seen.get(names[index]);
                if (data === undefined) return [];
                return [
                  [
                    id,
                    type === "app-state-sync-key"
                      ? proto.Message.AppStateSyncKeyData.fromObject(data)
                      : data,
                  ],
                ];
              }),
            );
          },
          async set(data) {
            const writes: mongo.AnyBulkWriteOperation<AuthRecord>[] = [];
            for (const [type, entries] of Object.entries(data)) {
              for (const [id, value] of Object.entries(entries ?? {})) {
                const _id = signalId(type, id);
                const filter = { _id };
                writes.push(
                  value == null
                    ? { deleteOne: { filter } }
                    : {
                        replaceOne: {
                          filter,
                          replacement: { sealed: encrypt(_id, value) },
                          upsert: true,
                        },
                      },
                );
              }
            }
            if (writes.length)
              await writeActive((session) =>
                records.bulkWrite(writes, { session }),
              );
          },
        },
      };
      return {
        state,
        saveCreds: async () => {
          const sealed = encrypt(credentialsId, state.creds);
          await writeActive((session) =>
            records.replaceOne(
              { _id: credentialsId },
              { sealed },
              { session, upsert: true },
            ),
          );
        },
      };
    },
  };
}
