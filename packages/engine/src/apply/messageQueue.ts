import type { Nullable } from "@thresholdkit/utilities";

// Unbounded, so a slow reader never holds the transaction. One reader only.
export const createMessageQueue = <Message>() => {
  const pending: Message[] = [];
  let closed = false;
  let wake: Nullable<() => void> = null;

  const notify = () => {
    wake?.();
    wake = null;
  };

  const isDrained = () => closed && pending.length === 0;

  const read = async function* read(): AsyncGenerator<Message, void> {
    while (!isDrained()) {
      const next = pending.shift();

      if (next === undefined) {
        const { promise, resolve } = Promise.withResolvers<void>();

        wake = resolve;
        await promise;
      } else {
        yield next;
      }
    }
  };

  return {
    close: () => {
      closed = true;
      notify();
    },
    push: (message: Message) => {
      pending.push(message);
      notify();
    },
    read
  };
};
