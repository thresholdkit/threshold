export type ApplySlots = {
  // Takes a slot synchronously, so two applies racing for the last one cannot both win.
  tryAcquire: () => boolean;
  release: () => void;
};

export const createApplySlots = ({ max }: { max: number }): ApplySlots => {
  let active = 0;

  return {
    release: () => {
      active -= 1;
    },
    tryAcquire: () => {
      if (active >= max) {
        return false;
      }

      active += 1;

      return true;
    }
  };
};
