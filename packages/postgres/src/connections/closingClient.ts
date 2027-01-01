import type { Nullable } from "@thresholdkit/utilities";

import { Client } from "pg";

type ConnectCallback = (error: Nullable<Error>, client?: Client) => void;

// pg reports a failed login but leaves its socket open, when the password source fails for one. The server then keeps
// the session until its authentication timeout, so enough failures use up every connection it has.
export class ClosingClient extends Client {
  override connect(): Promise<Client>;
  override connect(callback: ConnectCallback): void;
  override connect(callback?: ConnectCallback): Promise<Client> | void {
    if (callback === undefined) {
      return super.connect().catch((error: unknown) => {
        this.end().catch(() => undefined);
        throw error;
      });
    }

    super.connect((error: Nullable<Error>) => {
      if (error) {
        this.end().catch(() => undefined);
      }

      callback(error, this);
    });
  }
}
