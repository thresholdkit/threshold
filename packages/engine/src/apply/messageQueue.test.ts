import { describe, expect, it } from "vite-plus/test";

import { createMessageQueue } from "./messageQueue";

const THIRD = 3;

describe("createMessageQueue", () => {
  it("delivers messages pushed before and after the reader waits, in order", async () => {
    const queue = createMessageQueue<number>();
    const received: number[] = [];

    queue.push(1);

    const reading = (async () => {
      for await (const message of queue.read()) {
        received.push(message);
      }
    })();

    await Promise.resolve();
    queue.push(2);
    await Promise.resolve();
    queue.push(THIRD);
    queue.close();
    await reading;

    expect(received).toStrictEqual([1, 2, THIRD]);
  });

  it("ends after close, once the buffered messages are read", async () => {
    const queue = createMessageQueue<number>();

    queue.push(1);
    queue.close();

    const received: number[] = [];

    for await (const message of queue.read()) {
      received.push(message);
    }

    expect(received).toStrictEqual([1]);
  });
});
