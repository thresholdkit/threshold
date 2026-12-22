import { ok } from "@thresholdkit/utilities";

import type { CommandHandler, LedgerCommand } from "../runtime/engineCommand";

import { readLedger } from "./catalogQueries";

export const catalogLedger: CommandHandler<LedgerCommand> = async ({ tx }) => ok({ ledger: await readLedger(tx) });
