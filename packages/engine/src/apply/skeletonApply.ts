import type { Op, ProtocolIssue } from "@thresholdkit/migration-protocol";

// Stand-in until ops are applied: it accepts every op and writes nothing.
export const skeletonApply = async (_op: Op): Promise<{ warnings: ProtocolIssue[] }> => ({ warnings: [] });
