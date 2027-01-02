import { z } from "zod";

const fileFaultSchema = z.object({ code: z.string() });

// The code of an error of the file system, such as ` (EACCES)`, to end a sentence with.
export const describeFileFault = (error: unknown) => {
  const fault = fileFaultSchema.safeParse(error);

  return fault.success ? ` (${fault.data.code})` : "";
};

export const isMissingFile = (error: unknown) => fileFaultSchema.safeParse(error).data?.code === "ENOENT";
