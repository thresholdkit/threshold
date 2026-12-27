const drop = () => undefined;

// A listener is the caller's code, so a failure of it must not end the process or change an answer. What it throws is
// dropped, and so is what it rejects with when it is async, which its type does not say. It is not waited for.
export const toSafeListener =
  <Told>(listener: (told: Told) => void) =>
  (told: Told): void => {
    try {
      Promise.resolve(listener(told) as unknown).catch(drop);
    } catch {
      // Dropped, as said above.
    }
  };
