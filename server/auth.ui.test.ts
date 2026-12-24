import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { AuthorizationGate } from "@/components/AuthorizationGate";
import { sessions } from "@/lib/sessionStore";

const { auth } = vi.hoisted(() => ({ auth: vi.fn() }));
vi.mock("@/_core/hooks/useAuth", () => ({ useAuth: auth, useInactivityLogout: vi.fn() }));
vi.mock("@/lib/sessionLifecycle", () => ({ isLeaving: () => false, notice: "", retryAuthorization: vi.fn() }));

function render(result: object) {
  sessions.change({ access_token: "fixture", user: { id: "student" } });
  auth.mockReturnValue(result);
  return renderToStaticMarkup(createElement(AuthorizationGate, {}, "Authorized route"));
}

it.each(["Account banned", "Verify your email", "Account linking needs review", "Service unavailable"])(
  "withholds login success and presents the actionable denial for %s", message => {
    const html = render({ isAuthenticated: false, error: { data: { code: "FORBIDDEN" }, message } });
    expect(html).toContain(message);
    expect(html).toContain("Sign out");
    expect(html).toContain("Try again");
    expect(html).not.toContain("Authorized route");
  }
);

it("keeps the destination gated through pending, null and transport failure until app authorization", () => {
  expect(render({ loading: true })).not.toContain("Authorized route");
  expect(render({ isAuthenticated: false })).not.toContain("Authorized route");
  const offline = render({ error: { message: "private diagnostic" } });
  expect(offline).toContain("Check your connection");
  expect(offline).not.toContain("private diagnostic");
  expect(render({ isAuthenticated: true })).toContain("Authorized route");
});
