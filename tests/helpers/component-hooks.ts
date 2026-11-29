import { useRef, useState, useTransition } from "react";

// shortcut: Models value setters and one transition; use a DOM renderer for effects or concurrency.
export function mockComponentHooks() {
  const state: unknown[] = [];
  const refs: { current: unknown }[] = [];
  let cursor = 0;
  let refCursor = 0;
  let pending = false;
  let flight: Promise<void>;
  jest.mocked(useState).mockImplementation((initial?: unknown) => {
    const index = cursor++;
    if (index >= state.length) state.push(initial);
    return [
      state[index],
      (value: unknown) => {
        state[index] = value;
      },
    ];
  });
  jest.mocked(useRef).mockImplementation((initial: unknown) => {
    const index = refCursor++;
    if (index >= refs.length) refs.push({ current: initial });
    return refs[index];
  });
  jest.mocked(useTransition).mockImplementation(() => [
    pending,
    (callback) => {
      pending = true;
      flight = Promise.resolve(callback())
        .then(() => undefined)
        .finally(() => {
          pending = false;
        });
    },
  ]);
  return {
    render<T>(component: () => T) {
      cursor = 0;
      refCursor = 0;
      return component();
    },
    get transition() {
      return flight;
    },
  };
}
