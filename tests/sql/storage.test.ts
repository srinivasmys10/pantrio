import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type TestDb, type TestUser } from "./db";

/** The private "receipts" bucket: only people in the household that owns a receipt may see or add its photo. */
let db: TestDb;
let alice: TestUser, bob: TestUser, carol: TestUser, rA: string, rB: string;
const file = (id: string) => `${id}.jpg`;
const upload = (u: TestUser, name: string, bucket = "receipts") => db.as(u, `insert into storage.objects (bucket_id, name, owner) values ($1, $2, $3) returning name`, [bucket, name, u.id]);
const visible = async (u: TestUser) => (await db.as<{ name: string }>(u, `select name from storage.objects where bucket_id = 'receipts'`)).map((o) => o.name);

beforeAll(async () => {
  db = await createDb();
  [alice, bob, carol] = [await db.user("Alice"), await db.user("Bob"), await db.user("Carol")];
  for (const u of [alice, bob, carol]) await db.rpc(u, "ensure_household");
  await db.rpc(carol, "join_household", [(await db.rpc<any>(alice, "my_household")).invite_code, true]); // Carol shares Alice's household
  rA = (await db.as<{ id: string }>(alice, `insert into receipts (store) values ('A') returning id`))[0].id;
  rB = (await db.as<{ id: string }>(bob, `insert into receipts (store) values ('B') returning id`))[0].id;
});
afterAll(async () => db.close());

describe("the receipts bucket", () => {
  it("exists, is private, and only takes images", async () => {
    const [b] = await db.admin<any>(`select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'receipts'`);
    expect(b.public).toBe(false);
    expect(Number(b.file_size_limit)).toBeGreaterThan(0);
    expect(b.allowed_mime_types).toEqual(expect.arrayContaining(["image/jpeg"]));
  });
});

describe("adding a photo", () => {
  it("you can add the photo for your household's receipt", async () => {
    expect(await upload(alice, file(rA))).toEqual([{ name: file(rA) }]);
  });
  it("...and so can anyone else in that household", async () => {
    await db.admin(`delete from storage.objects where name = $1`, [file(rA)]);
    expect(await upload(carol, file(rA))).toHaveLength(1);
  });
  it("you can't add a photo for another household's receipt", async () => {
    await expect(upload(alice, file(rB))).rejects.toThrow(/row-level security/);
    await expect(upload(bob, file(rA))).rejects.toThrow(/row-level security/);
  });
  it("there must be a receipt for it", async () => {
    await expect(upload(alice, file(crypto.randomUUID()))).rejects.toThrow(/row-level security/);
  });
  it.each([
    ["a different extension", (id: string) => `${id}.png`],
    ["a folder in the path", (id: string) => `${alice.id}/${id}.jpg`],
    ["a path trying to climb out", (id: string) => `../${id}.jpg`],
    ["upper-case letters", (id: string) => `${id.toUpperCase()}.jpg`],
    ["extra text before the id", (id: string) => `x${id}.jpg`],
    ["a trailing space", (id: string) => `${id}.jpg `],
  ])("only plain <receipt id>.jpg names are accepted: %s is refused", async (_label, name) => {
    await expect(upload(alice, name(rA))).rejects.toThrow(/row-level security/);
  });
  it("only the receipts bucket has rules that allow uploads", async () => {
    await db.admin(`insert into storage.buckets (id, name, public) values ('other', 'other', false) on conflict do nothing`);
    await expect(upload(alice, file(rA), "other")).rejects.toThrow(/row-level security/);
  });
  it("a logged-out visitor can't upload", async () => {
    await expect(db.anon(`insert into storage.objects (bucket_id, name) values ('receipts', $1)`, [file(rA)])).rejects.toThrow(/row-level security|permission denied/);
  });
});

describe("seeing and removing photos", () => {
  beforeAll(async () => {
    await db.admin(`delete from storage.objects where bucket_id = 'receipts'`);
    await db.admin(`insert into storage.objects (bucket_id, name) values ('receipts', $1), ('receipts', $2)`, [file(rA), file(rB)]);
  });
  it("you see your household's photos and nobody else's", async () => {
    expect(await visible(alice)).toEqual([file(rA)]);
    expect(await visible(carol)).toEqual([file(rA)]);
    expect(await visible(bob)).toEqual([file(rB)]);
  });
  it("a logged-out visitor sees none", async () => {
    expect(await db.anon(`select 1 from storage.objects where bucket_id = 'receipts'`)).toEqual([]);
  });
  it("someone without a household sees none", async () => {
    expect(await visible(await db.user("Nobody"))).toEqual([]);
  });
  it("you can't remove another household's photo", async () => {
    expect(await db.as(alice, `delete from storage.objects where name = $1 returning 1`, [file(rB)])).toEqual([]);
    expect(await db.admin(`select 1 from storage.objects where name = $1`, [file(rB)])).toHaveLength(1);
  });
  it("you can't rename a photo to point at another receipt", async () => {
    expect(await db.as(alice, `update storage.objects set name = $2 where name = $1 returning 1`, [file(rA), file(rB)])).toEqual([]);
  });
  it("members of the household can remove its photos", async () => {
    expect(await db.as(carol, `delete from storage.objects where name = $1 returning 1`, [file(rA)])).toHaveLength(1);
  });
  it("after leaving a household you lose access to its photos", async () => {
    await db.admin(`insert into storage.objects (bucket_id, name) values ('receipts', $1)`, [file(rA)]);
    expect(await visible(carol)).toEqual([file(rA)]);
    await db.rpc(carol, "leave_household");
    expect(await visible(carol)).toEqual([]);
  });
});
