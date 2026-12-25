/**
 * bKash Tokenized Checkout V2 error codes, from the official reference:
 * https://developer.bka.sh/docs/payment-error-codes
 * https://developer.bka.sh/docs/refund-error-codes
 *
 * `kind` is this kit's own guidance on how an integration should react.
 * It is not part of bKash's documentation.
 */
export type ErrorKind =
  /** Your request or configuration is wrong. Fix the code; retrying won't help. */
  | "integration"
  /** The customer did something (wrong PIN, low balance). Show the message and let them try again. */
  | "customer"
  /** The payment or refund already reached a final state. Don't retry; query instead. */
  | "already_done"
  /** A temporary problem on bKash's side. Retry later, after checking status. */
  | "temporary"
  /** Not allowed for this account or transaction. Contact bKash or stop. */
  | "not_permitted";

export interface ErrorInfo {
  code: string;
  message: string;
  kind: ErrorKind;
}

const table: Array<[string, string, ErrorKind]> = [
  ["2001", "Invalid App Key", "integration"],
  ["2002", "Invalid Payment ID", "integration"],
  ["2003", "Process failed", "temporary"],
  ["2004", "Invalid firstPaymentDate", "integration"],
  ["2005", "Invalid frequency", "integration"],
  ["2006", "Invalid amount", "integration"],
  ["2007", "Invalid currency", "integration"],
  ["2008", "Invalid intent", "integration"],
  ["2009", "Invalid Wallet", "customer"],
  ["2010", "Invalid OTP", "customer"],
  ["2011", "Invalid PIN", "customer"],
  ["2012", "Invalid Receiver MSISDN", "integration"],
  ["2013", "Resend Limit Exceeded", "customer"],
  ["2014", "Wrong PIN", "customer"],
  ["2015", "Wrong PIN count exceeded", "customer"],
  ["2016", "Wrong verification code", "customer"],
  ["2017", "Wrong verification limit exceeded", "customer"],
  ["2018", "OTP verification time expired", "customer"],
  ["2019", "PIN verification time expired", "customer"],
  ["2020", "Exception Occurred", "temporary"],
  ["2021", "Invalid Mandate ID", "integration"],
  ["2022", "The mandate does not exist", "integration"],
  ["2023", "Insufficient Balance", "customer"],
  ["2024", "Exception occurred", "temporary"],
  ["2025", "Invalid request body", "integration"],
  ["2026", "The reversal amount cannot be greater than the original transaction amount", "integration"],
  ["2027", "The mandate corresponding to the payer reference number already exists and cannot be created again", "integration"],
  ["2028", "Reverse failed because the transaction serial number does not exist", "integration"],
  ["2029", "Duplicate for all transactions", "already_done"],
  ["2030", "Invalid mandate request type", "integration"],
  ["2031", "Invalid merchant invoice number", "integration"],
  ["2032", "Invalid transfer type", "integration"],
  ["2033", "Transaction not found", "integration"],
  ["2034", "The transaction cannot be reversed because the original transaction has been reversed", "already_done"],
  ["2035", "Reverse failed because the initiator has no permission to reverse the transaction", "not_permitted"],
  ["2036", "The direct debit mandate is not in Active state", "not_permitted"],
  ["2037", "The account of the debit party is in a state which prohibits execution of this transaction", "not_permitted"],
  ["2038", "Debit party identity tag prohibits execution of this transaction", "not_permitted"],
  ["2039", "The account of the credit party is in a state which prohibits execution of this transaction", "not_permitted"],
  ["2040", "Credit party identity tag prohibits execution of this transaction", "not_permitted"],
  ["2041", "Credit party identity is in a state which does not support the current service", "not_permitted"],
  ["2042", "Reverse failed because the initiator has no permission to reverse the transaction.", "not_permitted"],
  ["2043", "The security credential of the subscriber is incorrect.", "customer"],
  ["2044", "Identity has not subscribed to a product that contains the expected service or the identity is not in Active status.", "not_permitted"],
  ["2045", "The MSISDN of the customer does not exist.", "customer"],
  ["2046", "Identity has not subscribed to a product that contains requested service.", "not_permitted"],
  ["2047", "TLV Data Format Error", "integration"],
  ["2048", "Invalid Payer Reference", "integration"],
  ["2049", "Invalid Merchant Callback URL", "integration"],
  ["2050", "Agreement already exists between payer and merchant", "already_done"],
  ["2051", "Invalid Agreement ID", "integration"],
  ["2052", "Agreement is in incomplete state", "integration"],
  ["2053", "Agreement has already been cancelled", "already_done"],
  ["2054", "Agreement execution pre-requisite hasn't been met", "integration"],
  ["2055", "Invalid Agreement State", "integration"],
  ["2056", "Invalid Payment State", "already_done"],
  ["2057", "Not a bKash Account", "customer"],
  ["2058", "Not a Customer Wallet", "customer"],
  ["2059", "Multiple OTP request for a single session denied", "customer"],
  ["2060", "Payment execution pre-requisite hasn't been met", "integration"],
  ["2061", "This action can only be performed by the agreement or payment initiator party", "not_permitted"],
  ["2062", "The payment has already been completed", "already_done"],
  ["2063", "Mode is not valid as per request data", "integration"],
  ["2064", "This product mode currently unavailable", "temporary"],
  ["2065", "Mendatory field missing", "integration"],
  ["2066", "Agreement is not shared with other merchant", "not_permitted"],
  ["2067", "Invalid permission", "not_permitted"],
  ["2068", "Transaction has already been completed", "already_done"],
  ["2069", "Transaction has already been cancelled", "already_done"],
  ["2116", "The agreement execution has already been completed", "already_done"],
  ["2117", "The payment execution has already been completed", "already_done"],
  ["2118", "The Platform value is invalid", "integration"],
  ["2119", "The authorized payment has already been processed", "already_done"],
  ["503", "System is undergoing maintenance. Please try again later", "temporary"],
  // Refund-only codes
  ["2071", "Refund after %s days not allowed", "not_permitted"],
  ["2072", "Refund amount not valid", "integration"],
  ["2073", "Invalid SKU", "integration"],
  ["2074", "The transaction cannot be reversed", "not_permitted"],
  ["2075", "SKU Character Limit Exceeded", "integration"],
  ["2076", "Reason Character Limit Exceeded", "integration"],
  ["2077", "Invalid TrxID", "integration"],
  ["2078", "Invalid Reason", "integration"],
  ["2079", "Invalid app Token", "integration"],
  ["2080", "The identity is not permitted to initiate this transaction", "not_permitted"],
  ["2081", "The identity of the debit or credit party is in a state which prohibits the execution of this transaction", "not_permitted"],
  ["2082", "The merchant is not permitted to initiate this transaction", "not_permitted"],
  ["2127", "Transaction not yet completed", "integration"],
  // Seen in the docs' own examples
  ["3045", "Invalid TrxID", "integration"],
];

export const ERROR_CODES: ReadonlyMap<string, ErrorInfo> = new Map(
  table.map(([code, message, kind]) => [code, { code, message, kind }]),
);

const advice: Record<ErrorKind, string> = {
  integration: "Your request or setup is wrong. Fix the code or configuration; retrying the same request will fail again.",
  customer: "Caused by the customer. Show bKash's errorMessageEn to them and let them start a new payment.",
  already_done: "This already reached a final state. Do not retry: call Query Payment (or Refund Status) and use that result.",
  temporary: "Temporary problem at bKash. Check the real status with Query Payment first, then retry later.",
  not_permitted: "Not allowed for this account or transaction. Retrying won't help; contact bKash merchant support if unexpected.",
};

export function explainError(code: string): ErrorInfo & { advice: string; known: boolean } {
  const info = ERROR_CODES.get(String(code).trim());
  if (!info) {
    return {
      code: String(code),
      message: "Unknown bKash error code",
      kind: "integration",
      advice: "Not in bKash's published table. Check https://developer.bka.sh/docs/error-codes and query the payment status before retrying.",
      known: false,
    };
  }
  return { ...info, advice: advice[info.kind], known: true };
}

/** Thrown for any non-success bKash API response. */
export class BkashError extends Error {
  readonly code: string;
  readonly internalCode?: string;
  readonly kind: ErrorKind;
  readonly endpoint: string;
  readonly raw: unknown;

  constructor(endpoint: string, code: string, message: string, raw: unknown, internalCode?: string) {
    const info = explainError(code);
    super(`bKash ${endpoint} failed: [${code}] ${message || info.message}`);
    this.name = "BkashError";
    this.endpoint = endpoint;
    this.code = code;
    this.kind = info.kind;
    this.internalCode = internalCode;
    this.raw = raw;
  }
}

/** Thrown when bKash didn't answer in time. The operation may still have succeeded. */
export class BkashTimeoutError extends Error {
  readonly endpoint: string;
  constructor(endpoint: string, timeoutMs: number) {
    super(
      `bKash ${endpoint} did not respond within ${timeoutMs} ms. This is NOT a failure: check the real status (Query Payment / Refund Status) before doing anything else.`,
    );
    this.name = "BkashTimeoutError";
    this.endpoint = endpoint;
  }
}
