export class RequestDeadlineError extends Error {
  constructor() { super("Request deadline exceeded"); this.name = "RequestDeadlineError" }
}

/** Stops the caller awaiting a slow stage; already-dispatched writes may still commit. */
export function withinRequestBudget<T>(start: () => PromiseLike<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new RequestDeadlineError())
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new RequestDeadlineError())
    signal.addEventListener("abort", abort, { once: true })
    Promise.resolve().then(() => {
      if (signal.aborted) throw new RequestDeadlineError()
      return start()
    }).then(resolve, reject).finally(() => signal.removeEventListener("abort", abort))
  })
}
