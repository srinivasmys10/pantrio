import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("@/lib/supabase", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a), auth: { getSession: vi.fn() }, from: vi.fn(), channel: vi.fn() } }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: null }) }));

import {
  clearPendingInvite, formatCode, inviteLink, joinHousehold, leaveHousehold, memberName, normalizeCode, previewInvite, readPendingInvite,
  removeMember, renameHousehold, resetInviteCode, savePendingInvite, setDisplayName,
} from "@/lib/household";
import { store, setOnline } from "../setup";

describe("invite codes", () => {
  it.each([["abcde-12345", "ABCDE12345"], [" ab3 cd4 ef5 g ", "AB3CD4EF5G"], ["ABCDE12345", "ABCDE12345"], ["a-b_c.d", "ABCD"], ["", ""], ["éàü", ""]])("normalizeCode(%j) = %j", (input, want) => expect(normalizeCode(input)).toBe(want));
  it("formatCode splits a full code in the middle, and leaves anything else alone", () => {
    expect(formatCode("ABCDE12345")).toBe("ABCDE-12345");
    expect(formatCode("SHORT")).toBe("SHORT");
    expect(formatCode("")).toBe("");
    expect(formatCode("TOOLONGCODE1")).toBe("TOOLONGCODE1");
  });
  it("normalizing a formatted code gives the original back", () => expect(normalizeCode(formatCode("ABCDE12345"))).toBe("ABCDE12345"));
  it("inviteLink points at the join page on this site", () => expect(inviteLink("ABCDE12345")).toBe("http://localhost/join?code=ABCDE12345"));
});

describe("memberName", () => {
  it("prefers the chosen name, then the email's first part", () => {
    expect(memberName({ display_name: " Sam ", email: "sam.l@x.com" })).toBe("Sam");
    expect(memberName({ display_name: null, email: "sam.l@x.com" })).toBe("sam.l");
    expect(memberName({ display_name: "  ", email: "sam@x.com" })).toBe("sam");
    expect(memberName({ display_name: null, email: null })).toBe("Member");
    expect(memberName({ display_name: "", email: "" })).toBe("Member");
  });
});

describe("a pending invite (an invite link opened while signed out)", () => {
  beforeEach(() => vi.useFakeTimers());
  it("is remembered in tidy form and can be read back", () => {
    savePendingInvite("abcde-12345");
    expect(readPendingInvite()).toBe("ABCDE12345");
  });
  it("ignores an empty code", () => {
    savePendingInvite("---");
    expect(readPendingInvite()).toBeNull();
  });
  it("is forgotten after 7 days", () => {
    savePendingInvite("ABCDE12345");
    vi.advanceTimersByTime(7 * 86_400_000 - 1000);
    expect(readPendingInvite()).toBe("ABCDE12345");
    vi.advanceTimersByTime(2000);
    expect(readPendingInvite()).toBeNull();
    expect(store.has("pantrio:pending-invite")).toBe(false); // and cleaned up
  });
  it("can be cleared", () => {
    savePendingInvite("ABCDE12345");
    clearPendingInvite();
    expect(readPendingInvite()).toBeNull();
  });
  it("copes with damaged saved data", () => {
    store.set("pantrio:pending-invite", "{oops");
    expect(readPendingInvite()).toBeNull();
    store.set("pantrio:pending-invite", "null");
    expect(readPendingInvite()).toBeNull();
  });
  it("the latest invite replaces an older one", () => {
    savePendingInvite("AAAAAAAAAA");
    savePendingInvite("BBBBBBBBBB");
    expect(readPendingInvite()).toBe("BBBBBBBBBB");
  });
});

describe("household actions (they all need the internet)", () => {
  beforeEach(() => rpc.mockReset());
  afterEach(() => void (setOnline(true)));

  it.each([
    ["previewInvite", () => previewInvite("ABCDE12345"), "preview_invite", { p_code: "ABCDE12345" }],
    ["joinHousehold", () => joinHousehold("ABCDE12345", true), "join_household", { p_code: "ABCDE12345", p_bring_items: true }],
    ["leaveHousehold", () => leaveHousehold(), "leave_household", undefined],
    ["removeMember", () => removeMember("u-2"), "remove_member", { p_user_id: "u-2" }],
    ["renameHousehold", () => renameHousehold("Smiths"), "rename_household", { p_name: "Smiths" }],
    ["resetInviteCode", () => resetInviteCode(), "reset_invite_code", undefined],
    ["setDisplayName", () => setDisplayName("Sam"), "set_display_name", { p_name: "Sam" }],
  ] as const)("%s calls %s with the right arguments", async (_n, act, fn, args) => {
    rpc.mockResolvedValue({ data: "result", error: null });
    expect(await act()).toBe("result");
    expect(rpc).toHaveBeenCalledWith(fn, args);
  });
  it("removeMember hands back the new invite code", async () => {
    rpc.mockResolvedValue({ data: "NEWCODE123", error: null });
    expect(await removeMember("u-2")).toBe("NEWCODE123");
  });
  it("turns a database error into a readable one", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "That invite code isn't valid." } });
    await expect(joinHousehold("X", true)).rejects.toThrow("That invite code isn't valid.");
  });
  it("refuses, without asking the server, when offline", async () => {
    setOnline(false);
    await expect(leaveHousehold()).rejects.toThrow(/offline/i);
    expect(rpc).not.toHaveBeenCalled();
  });
});
