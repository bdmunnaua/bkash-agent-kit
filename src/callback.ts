export type CallbackStatus = "success" | "failure" | "cancel" | "unknown";

export interface ParsedCallback {
  paymentId?: string;
  status: CallbackStatus;
  /** What your server should do next. */
  nextStep: string;
}

/**
 * Read the URL bKash redirected the customer to.
 * Accepts both `paymentId` (V2) and `paymentID` (older versions) query parameters.
 *
 * A "success" callback is NOT proof of payment: anyone can open that URL.
 * It only means it is time to call Execute Payment.
 */
export function parseCallback(url: string | URL, base = "http://localhost"): ParsedCallback {
  const u = typeof url === "string" ? new URL(url, base) : url;
  const p = u.searchParams;
  const paymentId = p.get("paymentId") ?? p.get("paymentID") ?? undefined;
  const raw = (p.get("status") ?? "").toLowerCase();
  const status: CallbackStatus =
    raw === "success" ? "success" : raw === "failure" || raw === "failed" ? "failure" : raw === "cancel" || raw === "cancelled" ? "cancel" : "unknown";

  const nextStep =
    !paymentId
      ? "No paymentId in the callback. Ignore it, or look the order up and call Query Payment."
      : status === "success"
        ? "Call Execute Payment (server-side) with this paymentId. Mark paid only if it returns transactionStatus \"Completed\"."
        : status === "unknown"
          ? "Unrecognized status. Call Query Payment to find the real state."
          : `Customer ${status === "cancel" ? "cancelled" : "failed verification"}. Do not execute. Show a retry option that starts a new Create Payment.`;

  return { paymentId, status, nextStep };
}
