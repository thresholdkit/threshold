import { defineTenancy } from "@thresholdkit/gateway";
import { z } from "zod";

export const tenancy = defineTenancy({ schema: z.null() });
