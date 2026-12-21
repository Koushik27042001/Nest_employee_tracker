import { test, expect } from "@playwright/test";

test("publishing moves a draft once and editing keeps it published", async ({ page }) => {
  const row = {
    _id: "0123456789abcdef01234567", revision: 0, status: "pending", createdAt: "2026-01-01T00:00:00Z",
    fields: { title: "Operations guide", body: "Example article" }, note: "",
  };
  const saves: string[] = [];
  await page.route("**/api/v1/**", route => {
    const url = new URL(route.request().url());
    const reply = (data: unknown) => route.fulfill({ json: { data } });
    if (url.pathname.endsWith("/auth/session")) return reply({
      employeeId: "ADMIN", name: "Test Admin", role: "super-admin", permissions: ["website.manage"],
      shift: { name: "Day", start: "09:00", end: "18:00" },
    });
    if (url.pathname.endsWith("/auth/csrf-token")) return reply({ token: "test" });
    if (url.pathname.endsWith("/website/admin/summary")) return reply({ total: 1, byKind: { blogs: { [row.status]: 1 } } });
    if (url.pathname.endsWith("/website/admin")) {
      const status = url.searchParams.get("status");
      return reply(!status || status === row.status ? [row] : []);
    }
    if (url.pathname.endsWith("/website/admin/" + row._id)) {
      const patch = route.request().postDataJSON();
      expect(patch.revision).toBe(row.revision);
      saves.push(patch.status);
      Object.assign(row, patch, { revision: row.revision + 1 });
      return reply(row);
    }
    if (url.pathname.endsWith("/management/dashboard")) return reply({ birthdays: [], asOf: new Date(), people: [], rows: [] });
    return route.abort();
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Website Management", exact: true }).click();
  await page.getByRole("button", { name: "Blogs", exact: true }).click();
  const view = page.getByRole("group", { name: "Blog status" });
  await view.getByText("Drafts").click();
  const publish = page.getByRole("button", { name: "Approve & publish" });
  await expect(publish).toHaveCount(1);
  await publish.click();
  await expect(view.getByText("Published")).toContainText("1");
  await expect(page.getByText("Operations guide")).toHaveCount(0);
  await view.getByText("Published").click();
  await expect(page.locator(".website-status")).toHaveText("Published");
  await expect(publish).toHaveCount(0);
  await page.getByText("Edit post", { exact: true }).click();
  await page.getByLabel("Title", { exact: true }).fill("Revised guide");
  await page.getByRole("button", { name: "Save published changes" }).click();
  await expect(page.getByRole("heading", { name: "Revised guide" })).toBeVisible();
  await page.getByRole("button", { name: "Save published changes" }).click();
  await expect(page.getByText("No changes to save.")).toBeVisible();
  expect(saves).toEqual(["approved", "approved"]);
  await page.getByRole("button", { name: "Move to draft" }).click();
  await expect(view.getByText("Drafts")).toContainText("1");
  await view.getByText("Drafts").click();
  await expect(publish).toHaveCount(1);
});
