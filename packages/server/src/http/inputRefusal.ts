import { actionErrors, type DoorInput, httpErrors } from "@thresholdkit/gateway";
import { nook, type Nullable, ok, type SuccessOutput } from "@thresholdkit/utilities";

export type FieldPath = ReadonlyArray<number | string>;

export const tooLarge = () => nook({ code: httpErrors.bodyTooLarge.code });

export const refusedFields = (fields: ReadonlyArray<FieldPath>) =>
  nook({ code: actionErrors.invalidInput.code, fields });

export type InputRefusal = ReturnType<typeof refusedFields> | ReturnType<typeof tooLarge>;

// The Door's lazy input, from a function that reads a request. The Door only carries the code of a refusal, so the rest
// is kept here.
export const toDoorInput = <Input>(read: () => Promise<InputRefusal | SuccessOutput<{ input: Input }>>) => {
  let refusal: Nullable<InputRefusal> = null;

  return {
    input: async (): Promise<DoorInput<Input>> => {
      const result = await read();

      if (result.ok) {
        return ok({ input: result.input });
      }

      refusal = result;

      return nook({ code: actionErrors.invalidInput.code });
    },
    refused: () => refusal
  };
};
