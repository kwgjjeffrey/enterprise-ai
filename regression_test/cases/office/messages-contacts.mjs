import { officeFixture } from "../../support/office-fixtures.mjs";

export const USECASE = {
  name: "Find a person and choose a group by portrait",
  description:
    "Search an isolated directory by name, username, full pinyin and initials. Open a conversation twice, check the original room is reused, then select and remove contacts using both columns and the keyboard. Verify profile images, image failure, Escape, focus return, phone layout and clean up private test records.",
};
export const META = {
  "id": "ats.office.messages.contacts",
  "module": "office/messages",
  "surface": "gui",
  "priority": "critical",
  "origin": "bug",
  "status": "active",
  "effects": "isolated-write",
  "locks": [
    "write:office-unread"
  ],
  "cost": "normal",
  "requires": [],
  "affectedPaths": [
    "frontend/src/features/messages",
    "frontend/src/features/workspace/PersonAvatar.tsx",
    "server/src/people",
    "server/src/messages"
  ],
  "statusReason": "Reviewed Run 20261226T044736Z-faebad54 Round 3. All 16 assertions passed including pinyin, duplicate names, real and broken images, reusing the first room, keyboard selection, narrow layout, focus return and isolated cleanup."
};
export const REQUIREMENTS = {
  api: { state: "ready" },
  database: { state: "migrated" },
  fixtures: { state: "ready" },
};

export async function run(ctx) {
  const p = ctx.page;
  const { origin, addPerson, sql, cleanPeople, cleanRooms } = officeFixture(ctx);
  const check = (name, actual, expected) => ctx.assert(name, actual, expected);
  const button = (name, root = p) => root.getByRole("button", { name, exact: true });
  const search = p.getByRole("textbox", { name: "Search conversations and messages" });
  const plus = button("New group");
  const chooser = p.getByRole("dialog");
  const query = chooser.getByRole("textbox", { name: "Search people" });
  const choices = chooser.getByRole("region", { name: "Contacts", exact: true });
  const selection = chooser.getByRole("region", { name: "Selected members" });
  const loaded = (item) => item.locator("img").evaluate((img) => img.complete && img.naturalWidth > 0);
  const creates = [];
  p.on("request", (r) => {
    if (r.method() === "POST" && r.url() === origin + "/api/messages")
      creates.push(r.postDataJSON().memberIds);
  });
  try {
    const user = addPerson(),
      other = addPerson();
    const name = "吕佳玲";
    const contact = (username) => button("Chat with " + name).filter({ hasText: "@" + username });
    // The first account has a valid profile image, the second a broken one.
    // Both keep the same display name so selection must use their account IDs.
    const image = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";
    sql(
      "UPDATE auth_users SET display_name='" +
        name +
        "',avatar_url=CASE WHEN id='" +
        user +
        "' THEN '" +
        image +
        "' ELSE 'data:image/gif;base64,AAAA' END WHERE id IN ('" +
        user +
        "','" +
        other +
        "')",
    );
    await p.setViewportSize({ width: 1280, height: 810 });
    await p.goto(origin + "/messages");
    for (const term of [name, "lvjialing", "lü jia ling", "ljl", "@" + user.toUpperCase()]) {
      await search.fill(term);
      await contact(user).waitFor();
      await check("A unique result per person for " + term, await contact(user).count(), 1);
    }
    await check("A usable employee image loads in search", await loaded(contact(user)), true);
    await search.fill(name);
    await contact(other).getByText("吕佳", { exact: true }).waitFor();
    await check(
      "A broken image falls back to a legible avatar",
      await contact(other).locator("img").count(),
      0,
    );
    await search.fill(user);
    const receipt = p.waitForResponse(
      (r) => r.request().method() === "POST" && r.url() === origin + "/api/messages",
    );
    await search.press("Enter");
    const { id } = await (await receipt).json();
    await p.waitForURL(origin + "/messages/" + id);
    await p.locator(".im-text").waitFor();
    const first = p.url();
    await search.fill("@" + user);
    await contact(user).click();
    await p.waitForFunction(() => document.querySelector(".im-find input")?.value === "");
    await check(
      "Opening a person reuses the private chat with no second create",
      [p.url(), creates],
      [first, [[user]]],
    );

    await plus.click();
    await query.waitFor();
    await check("No recipients means no submission", await button("Create group").isDisabled(), true);
    await query.fill("no-such-person-" + user);
    await chooser.getByText("No people found").waitFor();
    await query.press("Escape");
    await check(
      "Escape clears only a nonempty lookup",
      [await chooser.isVisible(), await query.inputValue()],
      [true, ""],
    );
    await query.fill("ljl");
    await choices.getByRole("checkbox", { name: name + " @" + user }).check();
    await check(
      "Identical names retain account labels in both columns",
      [
        await choices.getByText("@" + other, { exact: true }).isVisible(),
        await selection.getByText("@" + user, { exact: true }).isVisible(),
      ],
      [true, true],
    );
    await button("Remove " + name + " @" + user).click();
    await query.fill("Kai Lin");
    await query.press("Enter");
    const kai = choices.getByRole("checkbox", { name: /Kai Lin/ });
    await button("Remove Kai Lin · Mock").waitFor();
    await check(
      "Selected people share the same visible portrait",
      [
        await loaded(choices.locator(".im-choice").filter({ hasText: "Kai Lin" })),
        await loaded(selection),
        await kai.isChecked(),
        await query.inputValue(),
      ],
      [true, true, true, ""],
    );
    await query.fill("mock.mia");
    await query.press("ArrowDown");
    await p.keyboard.press("Space");
    await chooser.getByText("2 selected").waitFor();
    await check(
      "Changing the query keeps both choices and hides unrelated people",
      [
        await selection.locator("img").count(),
        await choices.getByText(name).count(),
        await button("Create group").isEnabled(),
      ],
      [2, 0, true],
    );
    await ctx.screenshot("Portrait list and selected people");
    await button("Remove Kai Lin · Mock").click();
    await check(
      "Remove unchecks the same person",
      [await kai.isChecked(), await selection.locator("img").count()],
      [false, 1],
    );
    await p.setViewportSize({ width: 390, height: 844 });
    await kai.check();
    await check(
      "The mobile selection stays inside the dialog",
      await chooser.evaluate(
        (node) => node.scrollWidth <= node.clientWidth && node.getBoundingClientRect().right <= innerWidth,
      ),
      true,
    );
    await ctx.screenshot("Phone selection with two contacts");
    await p.setViewportSize({ width: 1280, height: 810 });
    await p.keyboard.press("Escape");
    await chooser.waitFor({ state: "hidden" });
    await check(
      "Cancel creates no group and restores focus to the plus",
      [creates.length, await plus.evaluate((node) => node === document.activeElement)],
      [1, true],
    );
  } finally {
    cleanRooms();
    cleanPeople();
  }
}
