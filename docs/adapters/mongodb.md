# MongoDB adapter

Works with MongoDB 5 and later through the official [`mongodb`](https://www.mongodb.com/docs/drivers/node/current/) driver, version 6 or later.

## 1. Create the indexes

Run this once per deployment, before the app takes traffic. It is safe to repeat.

```ts
import { MongoClient } from "mongodb";
import { quickTixCreateMongodbIndexes } from "quicktix/adapters/mongodb";

const mongoClient = new MongoClient(process.env.MONGODB_URL ?? "");

await quickTixCreateMongodbIndexes(mongoClient.db("your_app"));
await mongoClient.close();
```

::: warning Do not skip this step
Grouping relies on a unique index. Without it, identical errors that arrive together can open several tickets.
:::

## 2. Create the adapter

```ts
import { MongoClient } from "mongodb";
import { createQuickTixMongodbAdapter } from "quicktix/adapters/mongodb";

const mongoClient = new MongoClient(process.env.MONGODB_URL ?? "");

export const storage = createQuickTixMongodbAdapter({
  database: mongoClient.db("your_app"),
});
```

With Mongoose, pass `mongoose.connection.db` once it is connected. Its driver version must also be 6 or later.

## Good to know

- Collections have the same names as the SQL tables. Fields use the TypeScript names, such as `reporterUserId`.
- Timestamps are stored as BSON dates.
- MongoDB has no cascading deletes, so the adapter deletes attached records first and the ticket last. If that is interrupted, run the deletion again.
- No replica set is needed, because the adapter does not use transactions.
- New comments, attachments and history entries are first saved in the ticket's `pendingRecords` field, together with the change they belong to. They are then moved to their own collections. If that is interrupted, QuickTix still finds them, and the next change to the ticket moves them. If you read the collections yourself, look in `pendingRecords` too.
- If the same comment or attachment ID is sent twice at the same moment, it is stored once, but its history entry can appear twice.
