import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type TestDb, type TestUser } from "./db";

/** recipes.engineer_card: shared with the household like the rest of the recipe, and kept to a sensible shape and size. */
let db: TestDb;
let alice: TestUser, bob: TestUser;
let recipeId: string;
beforeAll(async () => {
  db = await createDb();
  alice = await db.user("CardAlice");
  bob = await db.user("CardBob");
  await db.rpc(alice, "ensure_household");
  await db.rpc(bob, "ensure_household");
  recipeId = (await db.as<{ id: string }>(alice, `insert into recipes (batch_id, title) values (gen_random_uuid(), 'Noodles') returning id`))[0].id;
});
afterAll(async () => db.close());

const card = { v: 1, fingerprint: "fp", before: [], notes: [], made_at: "", ops: [{ action: "serve", inputs: [{ ing: 0 }] }] };
const setCard = (u: TestUser, value: unknown) =>
  db.as(u, `update recipes set engineer_card = $1::jsonb where id = $2 returning id`, [JSON.stringify(value), recipeId]);

describe("recipes.engineer_card", () => {
  it("starts empty, and a household member can save a card", async () => {
    expect((await db.as<{ c: unknown }>(alice, `select engineer_card as c from recipes where id = $1`, [recipeId]))[0].c).toBeNull();
    expect(await setCard(alice, card)).toHaveLength(1);
    expect((await db.as<{ c: unknown }>(alice, `select engineer_card as c from recipes where id = $1`, [recipeId]))[0].c).toEqual(card);
  });
  it("another household can't see or change it", async () => {
    expect(await db.as(bob, `select engineer_card from recipes where id = $1`, [recipeId])).toEqual([]);
    expect(await setCard(bob, { ...card, notes: ["hacked"] })).toEqual([]);
  });
  it("must be an object", async () => {
    await expect(setCard(alice, [1, 2])).rejects.toThrow(/recipes_engineer_card_check/);
    await expect(setCard(alice, "card")).rejects.toThrow(/recipes_engineer_card_check/);
  });
  it("can't be huge", async () => {
    await expect(setCard(alice, { ...card, notes: ["x".repeat(25_000)] })).rejects.toThrow(/recipes_engineer_card_check/);
  });
});
