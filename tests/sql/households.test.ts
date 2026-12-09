import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type TestDb, type TestUser } from "./db";

let db: TestDb;
beforeAll(async () => void (db = await createDb()));
afterAll(async () => db.close());

let n = 0;
// Like the app, which asks for the household as soon as someone signs in.
async function person(name = "Sam") {
  const u = await db.user(`${name}${++n}`);
  await db.rpc(u, "ensure_household");
  return u;
}
const home = (u: TestUser) => db.rpc<any>(u, "my_household");
const codeOf = async (u: TestUser) => (await home(u)).invite_code as string;
const membersOf = async (u: TestUser) => (await home(u)).members.map((m: any) => m.user_id) as string[];
const rejects = (p: Promise<unknown>, re: RegExp | string) => expect(p).rejects.toThrow(re);
const addItem = (u: TestUser, name: string, quantity = 1, location = "pantry", expiry: string | null = null) =>
  db.as(u, `insert into items (name, quantity, location, expiry_date) values ($1, $2, $3, $4) returning id`, [name, quantity, location, expiry]);
const itemsOf = (u: TestUser) => db.as<{ name: string; quantity: string; expiry_date: string | null; location: string }>(u, `select name, quantity, location, expiry_date::text from items order by name, location`);

describe("starting a household", () => {
  it("every new person gets their own household, as owner, named after them", async () => {
    const a = await person("Alice");
    const h = await home(a);
    expect(h.name).toBe(`${a.name}'s kitchen`);
    expect(h.my_role).toBe("owner");
    expect(h.members).toHaveLength(1);
    expect(h.members[0]).toMatchObject({ user_id: a.id, role: "owner", display_name: a.name, email: a.email });
  });
  it("is created once, however many times it is asked for", async () => {
    const a = await person();
    const first = await db.rpc<string>(a, "ensure_household");
    expect(await db.rpc<string>(a, "ensure_household")).toBe(first);
    expect((await home(a)).id).toBe(first);
    const { rows } = await db.pg.query(`select count(*)::int as n from households h join household_members m on m.household_id = h.id where m.user_id = $1`, [a.id]);
    expect((rows[0] as any).n).toBe(1);
  });
  it("falls back to the email name when there's no profile name", async () => {
    const u = await db.user("zed");
    const nameless = { ...u, name: "", email: "sam.lee@test.dev" };
    // household members row was never created for this fake identity: it's created on first use
    await db.pg.query(`insert into auth.users (id, email) values ($1, $2) on conflict do nothing`, [nameless.id, nameless.email]);
    expect((await home(nameless)).name).toBe("Sam.Lee's kitchen");
  });
  it("caps very long names so the household name stays valid", async () => {
    const u = await db.user("x".repeat(80));
    const h = await home({ ...u, name: "y".repeat(80) });
    expect(h.name.length).toBeLessThanOrEqual(60);
  });
  it("needs a signed-in user", async () => {
    await rejects(db.anon(`select public.ensure_household()`), /permission denied|sign in/i);
  });
});

describe("invite codes", () => {
  it("are 10 characters from an alphabet with no look-alikes (0 O 1 I L)", async () => {
    const rows = await db.admin<{ c: string }>(`select public.new_invite_code() as c from generate_series(1, 300)`);
    for (const { c } of rows) expect(c).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{10}$/);
    expect(new Set(rows.map((r) => r.c)).size).toBe(300);
  });
  it("normalize_invite_code ignores case, spaces and dashes", async () => {
    const [r] = await db.admin<{ c: string }>(`select public.normalize_invite_code(' ab3-cd 4ef ') as c`);
    expect(r.c).toBe("AB3CD4EF");
    const [n] = await db.admin<{ c: string | null }>(`select public.normalize_invite_code(null) as c`);
    expect(n.c).toBe("");
  });
  it("preview shows who you'd be joining without joining", async () => {
    const owner = await person("Olivia"), guest = await person("Gus");
    const code = await codeOf(owner);
    const p = await db.rpc<any>(guest, "preview_invite", [code]);
    expect(p).toMatchObject({ name: `${owner.name}'s kitchen`, member_count: 1, owner_name: owner.name, already_member: false, full: false });
    expect(await membersOf(guest)).not.toContain(owner.id);
  });
  it("preview accepts a code typed in any case, with spaces or dashes", async () => {
    const owner = await person(), guest = await person();
    const code = await codeOf(owner);
    const messy = ` ${code.slice(0, 5).toLowerCase()}-${code.slice(5).toLowerCase()} `;
    expect((await db.rpc<any>(guest, "preview_invite", [messy])).name).toContain("kitchen");
  });
  it("preview of an unknown code is null (not an error), and needs sign-in", async () => {
    const u = await person();
    expect(await db.rpc(u, "preview_invite", ["ZZZZZZZZZZ"])).toBeNull();
    expect(await db.rpc(u, "preview_invite", [""])).toBeNull();
    await rejects(db.anon(`select public.preview_invite('X')`), /permission denied|sign in/i);
  });
  it("preview knows when you're already a member", async () => {
    const owner = await person();
    expect((await db.rpc<any>(owner, "preview_invite", [await codeOf(owner)])).already_member).toBe(true);
  });
});

describe("joining", () => {
  it("puts you in the same household as the person who invited you", async () => {
    const a = await person("Ann"), b = await person("Ben");
    const bOld = (await home(b)).id;
    await db.rpc(b, "join_household", [await codeOf(a), true]);
    expect((await home(b)).id).toBe((await home(a)).id);
    expect(await membersOf(a)).toEqual(expect.arrayContaining([a.id, b.id]));
    expect((await home(b)).my_role).toBe("member");
    const { rows } = await db.pg.query(`select 1 from households where id = $1`, [bOld]);
    expect(rows).toHaveLength(0); // the empty household you left behind is cleaned up
  });
  it("accepts the code in lowercase", async () => {
    const a = await person(), b = await person();
    await db.rpc(b, "join_household", [(await codeOf(a)).toLowerCase(), true]);
    expect(await membersOf(b)).toContain(a.id);
  });
  it("rejects a wrong code with a helpful message", async () => {
    const b = await person();
    await rejects(db.rpc(b, "join_household", ["NOTACODE12", true]), /isn't valid/);
    await rejects(db.rpc(b, "join_household", ["", true]), /isn't valid/);
  });
  it("joining the household you're already in changes nothing", async () => {
    const a = await person();
    const id = (await home(a)).id;
    expect(await db.rpc(a, "join_household", [await codeOf(a), false])).toBe(id);
    expect((await home(a)).my_role).toBe("owner");
  });
  it("keeps your display name", async () => {
    const a = await person("Ann"), b = await person("Ben");
    await db.rpc(b, "set_display_name", ["Benny"]);
    await db.rpc(b, "join_household", [await codeOf(a), true]);
    const me = (await home(b)).members.find((m: any) => m.user_id === b.id);
    expect(me.display_name).toBe("Benny");
  });
  it("holds at most 10 people", async () => {
    const owner = await person("Owner");
    const code = await codeOf(owner);
    for (let i = 0; i < 9; i++) await db.rpc(await person(), "join_household", [code, true]);
    expect((await home(owner)).members).toHaveLength(10);
    expect((await db.rpc<any>(await person(), "preview_invite", [code])).full).toBe(true);
    await rejects(db.rpc(await person(), "join_household", [code, true]), /full/);
  });

  describe("bringing your items along", () => {
    it("moves your items into the household you join", async () => {
      const a = await person(), b = await person();
      await addItem(a, "Rice", 1);
      await addItem(b, "Pasta", 2);
      await db.rpc(b, "join_household", [await codeOf(a), true]);
      expect((await itemsOf(a)).map((i) => i.name)).toEqual(["Pasta", "Rice"]);
      expect((await itemsOf(b)).map((i) => i.name)).toEqual(["Pasta", "Rice"]);
    });
    it("merges duplicates (same name and place): quantities add up and the earlier use-by date wins", async () => {
      const a = await person(), b = await person();
      await addItem(a, "Milk", 1, "fridge", "2026-12-20");
      await addItem(b, "milk", 2, "fridge", "2026-12-15");
      await addItem(b, "Milk", 5, "freezer"); // different place: stays separate
      await db.rpc(b, "join_household", [await codeOf(a), true]);
      const items = await itemsOf(a);
      expect(items).toHaveLength(2);
      const fridge = items.find((i) => i.location === "fridge")!;
      expect(Number(fridge.quantity)).toBe(3);
      expect(fridge.expiry_date).toBe("2026-12-15");
      expect(Number(items.find((i) => i.location === "freezer")!.quantity)).toBe(5);
    });
    it("keeps purchase history, receipts and shopping list entries pointing at the right items", async () => {
      const a = await person(), b = await person();
      const [aMilk] = await addItem(a, "Milk", 1, "fridge");
      const [bMilk] = await addItem(b, "Milk", 1, "fridge");
      await db.as(b, `insert into purchases (item_id, item_name, quantity) values ($1, 'Milk', 1)`, [bMilk.id]);
      await db.as(b, `insert into shopping_list (item_id, name) values ($1, 'Milk')`, [bMilk.id]);
      await db.as(b, `insert into receipts (store, total) values ('Coles', 12.5)`);
      await db.rpc(b, "join_household", [await codeOf(a), true]);
      const [p] = await db.as<{ item_id: string }>(a, `select item_id from purchases`);
      const [s] = await db.as<{ item_id: string }>(a, `select item_id from shopping_list`);
      expect(p.item_id).toBe(aMilk.id);
      expect(s.item_id).toBe(aMilk.id);
      expect(await db.as(a, `select 1 from receipts`)).toHaveLength(1);
    });
    it("brings recipes and the menu too, keeping dishes linked to their recipes", async () => {
      const a = await person(), b = await person();
      const [r] = await db.as(b, `insert into recipes (batch_id, title, source) values (gen_random_uuid(), 'Soup', 'dictated') returning id`);
      await db.as(b, `insert into meal_plan (day, title, kind, recipe_id) values ('2026-12-10', 'Soup', 'recipe', $1)`, [r.id]);
      await db.rpc(b, "join_household", [await codeOf(a), true]);
      const [plan] = await db.as<{ recipe_id: string | null }>(a, `select recipe_id from meal_plan`);
      expect(plan.recipe_id).toBe(r.id);
    });
    it("moves learned item names too, without overwriting the household's own", async () => {
      const a = await person(), b = await person();
      await db.as(a, `insert into item_aliases (raw_text, name) values ('MLK 2L', 'Milk')`);
      await db.as(b, `insert into item_aliases (raw_text, name) values ('MLK 2L', 'Something else'), ('BRD', 'Bread')`);
      await db.rpc(b, "join_household", [await codeOf(a), true]);
      const rows = await db.as<{ raw_text: string; name: string }>(a, `select raw_text, name from item_aliases order by raw_text`);
      expect(rows).toEqual([{ raw_text: "BRD", name: "Bread" }, { raw_text: "MLK 2L", name: "Milk" }]);
    });
    it("'start fresh' leaves your old items behind (they're deleted with your old household)", async () => {
      const a = await person(), b = await person();
      await addItem(b, "Old stuff", 3);
      await db.rpc(b, "join_household", [await codeOf(a), false]);
      expect(await itemsOf(b)).toEqual([]);
      expect(await db.admin(`select 1 from items where name = 'Old stuff'`)).toHaveLength(0);
    });
    it("a member of a shared household doesn't take its items when moving on", async () => {
      const a = await person(), b = await person(), c = await person();
      await db.rpc(b, "join_household", [await codeOf(a), true]);
      await addItem(a, "Shared jam", 1);
      await db.rpc(b, "join_household", [await codeOf(c), true]);
      expect(await itemsOf(b)).toEqual([]);
      expect((await itemsOf(a)).map((i) => i.name)).toContain("Shared jam");
    });
  });
  it("when an owner moves on, the next person becomes owner", async () => {
    const a = await person("Ann"), b = await person("Ben"), c = await person("Cy");
    await db.rpc(b, "join_household", [await codeOf(a), true]);
    await db.rpc(a, "join_household", [await codeOf(c), true]);
    expect((await home(b)).my_role).toBe("owner");
  });
});

describe("leaving", () => {
  it("someone on their own has nothing to leave", async () => {
    await rejects(db.rpc(await person(), "leave_household"), /only member/);
  });
  it("a member leaves and starts a fresh household; the others keep everything", async () => {
    const a = await person(), b = await person();
    await db.rpc(b, "join_household", [await codeOf(a), true]);
    await addItem(a, "Flour", 1);
    const newId = await db.rpc<string>(b, "leave_household");
    expect(newId).not.toBe((await home(a)).id);
    expect((await home(b)).members).toHaveLength(1);
    expect(await itemsOf(b)).toEqual([]);
    expect((await itemsOf(a)).map((i) => i.name)).toContain("Flour");
    expect(await membersOf(a)).not.toContain(b.id);
  });
  it("keeps your display name in the new household", async () => {
    const a = await person(), b = await person();
    await db.rpc(b, "set_display_name", ["Bee"]);
    await db.rpc(b, "join_household", [await codeOf(a), true]);
    await db.rpc(b, "leave_household");
    expect((await home(b)).members[0].display_name).toBe("Bee");
  });
  it("when the owner leaves, the longest-standing member takes over", async () => {
    const a = await person(), b = await person(), c = await person();
    const code = await codeOf(a);
    await db.rpc(b, "join_household", [code, true]);
    await db.pg.query(`update household_members set joined_at = now() - interval '2 days' where user_id = $1`, [b.id]);
    await db.rpc(c, "join_household", [code, true]);
    await db.rpc(a, "leave_household");
    expect((await home(b)).my_role).toBe("owner");
    expect((await home(c)).my_role).toBe("member");
  });
  it("a household with nobody left is deleted, with its data", async () => {
    const [h] = await db.admin<{ id: string }>(`insert into households (name) values ('Temp') returning id`);
    const u = await db.user("Solo"); // a user with no household of their own yet
    await db.admin(`insert into household_members (user_id, household_id, role) values ($1, $2, 'owner')`, [u.id, h.id]);
    await db.admin(`insert into items (household_id, name) values ($1, 'Orphan')`, [h.id]);
    await db.admin(`delete from household_members where user_id = $1`, [u.id]);
    expect(await db.admin(`select 1 from households where id = $1`, [h.id])).toHaveLength(0);
    expect(await db.admin(`select 1 from items where name = 'Orphan'`)).toHaveLength(0);
  });
  it("deleting an owner's membership hands ownership on", async () => {
    const a = await person(), b = await person();
    await db.rpc(b, "join_household", [await codeOf(a), true]);
    await db.admin(`delete from household_members where user_id = $1`, [a.id]);
    expect((await home(b)).my_role).toBe("owner");
  });
});

describe("removing a member", () => {
  async function pair() {
    const owner = await person("Owner"), guest = await person("Guest");
    await db.rpc(guest, "join_household", [await codeOf(owner), true]);
    return { owner, guest };
  }

  it("takes them out of the household", async () => {
    const { owner, guest } = await pair();
    await db.rpc(owner, "remove_member", [guest.id]);
    expect(await membersOf(owner)).toEqual([owner.id]);
  });
  it("they land in a new empty kitchen of their own and can't see the old one's items", async () => {
    const { owner, guest } = await pair();
    await addItem(owner, "Private jam", 1);
    await db.rpc(owner, "remove_member", [guest.id]);
    expect(await itemsOf(guest)).toEqual([]);
    expect((await home(guest)).id).not.toBe((await home(owner)).id);
  });

  describe("the invite code changes (a removed person can't just rejoin)", () => {
    it("returns a new, valid code and the old one stops working", async () => {
      const { owner, guest } = await pair();
      const before = await codeOf(owner);
      const after = await db.rpc<string>(owner, "remove_member", [guest.id]);
      expect(after).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{10}$/);
      expect(after).not.toBe(before);
      expect(await codeOf(owner)).toBe(after);
      expect(await db.rpc(guest, "preview_invite", [before])).toBeNull();
    });
    it("the removed person cannot rejoin with the old code or link", async () => {
      const { owner, guest } = await pair();
      const old = await codeOf(owner);
      await db.rpc(owner, "remove_member", [guest.id]);
      await rejects(db.rpc(guest, "join_household", [old, true]), /isn't valid/);
      await rejects(db.rpc(guest, "join_household", [old.toLowerCase(), false]), /isn't valid/);
      expect(await membersOf(owner)).toEqual([owner.id]);
    });
    it("...and so can't read the household's data afterwards", async () => {
      const { owner, guest } = await pair();
      const old = await codeOf(owner);
      await addItem(owner, "Secret stash", 1);
      await db.rpc(owner, "remove_member", [guest.id]);
      await db.rpc(guest, "join_household", [old, true]).catch(() => {});
      expect((await itemsOf(guest)).map((i) => i.name)).not.toContain("Secret stash");
    });
    it("anyone else holding the old code is locked out too", async () => {
      const { owner, guest } = await pair();
      const old = await codeOf(owner);
      await db.rpc(owner, "remove_member", [guest.id]);
      await rejects(db.rpc(await person(), "join_household", [old, true]), /isn't valid/);
    });
    it("the new code works for a new person", async () => {
      const { owner, guest } = await pair();
      const fresh = await db.rpc<string>(owner, "remove_member", [guest.id]);
      const newcomer = await person();
      await db.rpc(newcomer, "join_household", [fresh, true]);
      expect(await membersOf(owner)).toContain(newcomer.id);
    });
    it("every removal makes a different code", async () => {
      const owner = await person();
      const code = await codeOf(owner);
      const seen = new Set([code]);
      for (let i = 0; i < 3; i++) {
        const g = await person();
        await db.rpc(g, "join_household", [await codeOf(owner), true]);
        seen.add(await db.rpc<string>(owner, "remove_member", [g.id]));
      }
      expect(seen.size).toBe(4);
    });
    it("a failed removal does not change the code", async () => {
      const { owner, guest } = await pair();
      const code = await codeOf(owner);
      await rejects(db.rpc(guest, "remove_member", [owner.id]), /owner/);
      await rejects(db.rpc(owner, "remove_member", [owner.id]), /Leave household/);
      await rejects(db.rpc(owner, "remove_member", [(await person()).id]), /isn't in your household/);
      expect(await codeOf(owner)).toBe(code);
    });
  });

  it("only the owner can remove people", async () => {
    const { owner, guest } = await pair();
    const third = await person();
    await db.rpc(third, "join_household", [await codeOf(owner), true]);
    await rejects(db.rpc(guest, "remove_member", [third.id]), /Only the household owner/);
    expect(await membersOf(owner)).toContain(third.id);
  });
  it("can't remove yourself (use Leave)", async () => {
    const { owner } = await pair();
    await rejects(db.rpc(owner, "remove_member", [owner.id]), /Leave household/);
  });
  it("can't remove someone from a different household", async () => {
    const { owner } = await pair();
    const stranger = await person();
    const code = await codeOf(owner);
    await rejects(db.rpc(owner, "remove_member", [stranger.id]), /isn't in your household/);
    expect(await codeOf(owner)).toBe(code);
    expect(await membersOf(stranger)).toEqual([stranger.id]);
  });
  it("needs a signed-in user", async () => {
    await rejects(db.anon(`select public.remove_member(gen_random_uuid())`), /permission denied/);
  });
});

describe("upgrading a database that has the old remove_member (migration 07)", () => {
  it("replaces the old function (returned nothing) with the one that changes the code", async () => {
    const old = await createDb();
    try {
      // put the previous version of the function back, as an existing project would have it
      await old.pg.exec(`
        drop function public.remove_member(uuid);
        create function public.remove_member(p_user_id uuid) returns void language plpgsql security definer set search_path = public as $$
        begin
          if not exists (select 1 from household_members where user_id = auth.uid() and role = 'owner') then raise exception 'Only the household owner can remove members.'; end if;
          delete from household_members where user_id = p_user_id and household_id = public.my_household_id();
        end $$;`);
      const owner = await old.user("O"), guest = await old.user("G");
      const code = (await old.rpc<any>(owner, "my_household")).invite_code;
      await old.rpc(guest, "join_household", [code, true]);
      await old.rpc(owner, "remove_member", [guest.id]);
      await old.rpc(guest, "join_household", [code, true]); // the bug: this worked
      expect((await old.rpc<any>(owner, "my_household")).members).toHaveLength(2);

      await old.pg.exec(await import("node:fs").then((fs) => fs.readFileSync("supabase/migrations/07_rotate_invite_on_remove.sql", "utf8")));
      await old.rpc(owner, "remove_member", [guest.id]);
      await expect(old.rpc(guest, "join_household", [code, true])).rejects.toThrow(/isn't valid/);

      // re-running the migration is harmless
      await old.pg.exec(await import("node:fs").then((fs) => fs.readFileSync("supabase/migrations/07_rotate_invite_on_remove.sql", "utf8")));
      expect(typeof (await old.rpc(owner, "reset_invite_code"))).toBe("string");
    } finally {
      await old.close();
    }
  });
});

describe("owner actions", () => {
  it("only the owner can reset the invite code; the old one then stops working", async () => {
    const a = await person(), b = await person();
    const old = await codeOf(a);
    await db.rpc(b, "join_household", [old, true]);
    await rejects(db.rpc(b, "reset_invite_code"), /Only the household owner/);
    expect(await codeOf(a)).toBe(old);
    const fresh = await db.rpc<string>(a, "reset_invite_code");
    expect(fresh).not.toBe(old);
    expect(await db.rpc(await person(), "preview_invite", [old])).toBeNull();
    expect(await db.rpc(await person(), "preview_invite", [fresh])).not.toBeNull();
    expect(await membersOf(a)).toContain(b.id); // people already in stay
  });
  it("only the owner can rename; names are trimmed, limited to 60 and can't be empty", async () => {
    const a = await person(), b = await person();
    await db.rpc(b, "join_household", [await codeOf(a), true]);
    await rejects(db.rpc(b, "rename_household", ["Nope"]), /Only the household owner/);
    await db.rpc(a, "rename_household", ["  The Smiths  "]);
    expect((await home(a)).name).toBe("The Smiths");
    await db.rpc(a, "rename_household", ["z".repeat(100)]);
    expect((await home(a)).name).toHaveLength(60);
    await rejects(db.rpc(a, "rename_household", ["   "]), /Give your household a name/);
    await rejects(db.rpc(a, "rename_household", [null]), /Give your household a name/);
  });
  it("anyone can set their own display name (trimmed, 40 characters, blank clears it)", async () => {
    const a = await person();
    await db.rpc(a, "set_display_name", ["  Annie  "]);
    expect((await home(a)).members[0].display_name).toBe("Annie");
    await db.rpc(a, "set_display_name", ["q".repeat(70)]);
    expect((await home(a)).members[0].display_name).toHaveLength(40);
    await db.rpc(a, "set_display_name", ["   "]);
    expect((await home(a)).members[0].display_name).toBeNull();
  });
  it("changing your name only changes your own row", async () => {
    const a = await person("Ann"), b = await person("Ben");
    await db.rpc(b, "join_household", [await codeOf(a), true]);
    await db.rpc(b, "set_display_name", ["Changed"]);
    const members = (await home(a)).members;
    expect(members.find((m: any) => m.user_id === a.id).display_name).toBe(a.name);
  });
});
