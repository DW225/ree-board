import type * as React from "react";
import { useEffect, useRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import RouteHeading from "./RouteHeading";

jest.mock("react", () => ({
  ...jest.requireActual<typeof React>("react"),
  useEffect: jest.fn(),
  useRef: jest.fn(),
}));

const focus = jest.fn();
const heading = { focus };
const body = { isConnected: true };
let active: object;

function render(name = "Product") {
  return RouteHeading({ children: name, className: "existing-heading" });
}

beforeEach(() => {
  jest.clearAllMocks();
  active = body;
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      body,
      get activeElement() {
        return active;
      },
    },
  });
  jest.mocked(useRef).mockReturnValue({ current: heading });
  jest.mocked(useEffect).mockImplementation((effect) => {
    effect();
  });
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, "document");
});

it("hands BODY focus to the destination heading without scrolling", () => {
  const html = renderToStaticMarkup(render());
  expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  expect(html).toContain('<h1 tabindex="-1"');
  expect(html).toContain("Product</h1>");
});

it("preserves a connected user control on mount", () => {
  active = { isConnected: true };
  render();
  expect(focus).not.toHaveBeenCalled();
});

it("hands disconnected focus to the destination heading", () => {
  active = { isConnected: false };
  render();
  expect(focus).toHaveBeenCalledTimes(1);
});
