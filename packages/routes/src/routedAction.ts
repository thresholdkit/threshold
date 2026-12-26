import type { z } from "zod";

/** What a router reads of an action. Whoever binds a router adds what its own actions have. */
export type RoutedAction = {
  /** What the action does to the data. A `GET` route runs only an action of the class that the router is bound to. */
  readonly class: string;
  readonly input: z.core.$ZodType;
  readonly name: string;
  readonly output: z.core.$ZodType;
};

/** Gives an action back with its exact type, so that a router knows its class. What else it holds stays. */
export const defineRoutedAction = <const Action extends RoutedAction>(action: Action): Action => action;
