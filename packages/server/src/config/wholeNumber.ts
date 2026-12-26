import { z } from "zod";

const MAX_PORT = 65_535;

export const wholeNumber = ({
  max = Number.MAX_SAFE_INTEGER,
  message,
  min
}: {
  max?: number;
  message: string;
  min: number;
}) => z.coerce.number({ error: message }).int(message).min(min, message).max(max, message);

export const portSchema = wholeNumber({ max: MAX_PORT, message: `must be a port from 1 to ${MAX_PORT}`, min: 1 });
