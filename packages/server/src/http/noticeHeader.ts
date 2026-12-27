import type { Notice } from "@thresholdkit/gateway";

// The code is a module's own text, so it is encoded: it cannot end the header or add a parameter to it.
export const noticeHeader = ({ at, code, severity }: Notice) =>
  [encodeURIComponent(code.toWellFormed()), `severity=${severity}`, ...(at ? [`at=${at.toISOString()}`] : [])].join(
    "; "
  );
