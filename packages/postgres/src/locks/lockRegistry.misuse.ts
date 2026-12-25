import { type LockKey, lockClasses } from "./lockRegistry";

const KEY_ID = 7;

declare const requireKey: (key: LockKey) => void;

const rawKey: [number, number] = [lockClasses.jobs, KEY_ID];

// @ts-expect-error a raw tuple is not a LockKey, which only the create functions make
requireKey(rawKey);
