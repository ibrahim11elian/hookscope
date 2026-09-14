const INTEGER_PATTERN = /^\d{1,15}$/;

export interface TimestampEvaluation {
  readonly seconds: number;
  /** Positive when the signed timestamp is older than the reference instant. */
  readonly skewSeconds: number;
  readonly withinTolerance: boolean;
}

/**
 * Evaluates a unix-seconds timestamp against a reference instant.
 *
 * The comparison is on absolute skew, unlike most provider SDKs which only reject timestamps in the
 * past. A debugger benefits from being told "this timestamp is 400 seconds in the future", because a
 * provider whose clock runs ahead is a real and otherwise baffling failure mode.
 */
export function evaluateTimestamp(
  rawTimestamp: string,
  reference: Date,
  toleranceSeconds: number | undefined,
): TimestampEvaluation | null {
  if (!INTEGER_PATTERN.test(rawTimestamp)) return null;

  const seconds = Number.parseInt(rawTimestamp, 10);
  if (!Number.isSafeInteger(seconds)) return null;

  const referenceSeconds = Math.floor(reference.getTime() / 1000);
  const skewSeconds = referenceSeconds - seconds;

  return {
    seconds,
    skewSeconds,
    withinTolerance: toleranceSeconds === undefined || Math.abs(skewSeconds) <= toleranceSeconds,
  };
}
