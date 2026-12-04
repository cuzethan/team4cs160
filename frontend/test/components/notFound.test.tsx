// @vitest-environment jsdom
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { NotFoundPage } from "../../src/NotFoundPage";
import { fakeServer, renderPage } from "./helpers";

describe("unknown pages", () => {
  it("shows a page-not-found message with links back to the store", async () => {
    fakeServer({
      "GET /api/auth/me": () => ({ status: 401, body: { error: "Not logged in." } }),
      "GET /api/notifications": () => ({ body: { notifications: [] } }),
    });
    renderPage(<NotFoundPage />, "/does-not-exist");

    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to the home page" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: "Browse groceries" })).toHaveAttribute("href", "/inventory");
  });
});
