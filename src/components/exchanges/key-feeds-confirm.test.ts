import { describe, it, expect } from "vitest";
import type { KeyFeed } from "@/lib/key-feeds";
import { strategyLinkedRefusal } from "./key-feeds-confirm";

/**
 * 294-14, UI-SPEC S8.3 / KEY-03 / FQ-10: the sentence that refuses the delete of
 * a key a strategy uses. Verbatim copy, built from the feeds read's names only.
 */
const feed = (name: string | null, id: string | null = name): KeyFeed => ({
  strategy_id: id,
  name,
  status: name === null ? null : "published",
  kind: name === null ? "composite" : "single",
});

describe("strategyLinkedRefusal", () => {
  it("answers null for a key that feeds no strategy, so it is deletable", () => {
    expect(strategyLinkedRefusal([], false)).toBeNull();
    expect(strategyLinkedRefusal([], true)).toBeNull();
  });

  it("names one strategy, twice, and offers Disconnect to an allocator or both", () => {
    expect(strategyLinkedRefusal([feed("Alpha")], false)).toBe(
      "Alpha uses this key, so it cannot be deleted. Disconnect it instead, or link another key to Alpha on its edit page first.",
    );
  });

  it("names several strategies and asks for another key on each", () => {
    expect(strategyLinkedRefusal([feed("Alpha"), feed("Beta")], false)).toBe(
      "Alpha and Beta use this key, so it cannot be deleted. Disconnect it instead, or link another key to each of them on its edit page first.",
    );
    expect(strategyLinkedRefusal([feed("Alpha"), feed("Beta"), feed("Gamma")], false)).toBe(
      "Alpha, Beta and Gamma use this key, so it cannot be deleted. Disconnect it instead, or link another key to each of them on its edit page first.",
    );
  });

  it("names a composite that holds the key in two windows once", () => {
    expect(strategyLinkedRefusal([feed("Alpha", "s-1"), feed("Alpha", "s-1")], false)).toBe(
      "Alpha uses this key, so it cannot be deleted. Disconnect it instead, or link another key to Alpha on its edit page first.",
    );
  });

  it.each([
    ["alone", [feed(null)]],
    ["beside a named one (linking another key to that one would not unlock it)", [feed("Alpha"), feed(null)]],
    ["with a blank name", [feed("  ", "s-1")]],
  ])("a composite with no readable name %s takes the nameless sentence", (_case, feeds) => {
    expect(strategyLinkedRefusal(feeds, false)).toBe(
      "A composite strategy you do not manage uses this key, so it cannot be deleted. Disconnect it instead.",
    );
    expect(strategyLinkedRefusal(feeds, true)).toBe(
      "A composite strategy you do not manage uses this key, so it cannot be deleted. Use the contact form to have it checked.",
    );
  });

  it("never mentions Disconnect to a manager, who is not offered it", () => {
    expect(strategyLinkedRefusal([feed("Alpha")], true)).toBe(
      "Alpha uses this key, so it cannot be deleted. Link another key to Alpha on its edit page first.",
    );
    expect(strategyLinkedRefusal([feed("Alpha"), feed("Beta")], true)).toBe(
      "Alpha and Beta use this key, so it cannot be deleted. Link another key to each of them on its edit page first.",
    );
    for (const feeds of [[feed("Alpha")], [feed("Alpha"), feed("Beta")], [feed(null)]]) {
      expect(strategyLinkedRefusal(feeds, true)).not.toMatch(/disconnect/i);
    }
  });

  it("returns a name holding markup as plain text", () => {
    expect(strategyLinkedRefusal([feed("<b>Alpha</b>")], false)).toContain(
      "<b>Alpha</b> uses this key",
    );
  });
});
