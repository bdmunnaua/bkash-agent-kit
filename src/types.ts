/** Field names follow bKash Tokenized Checkout V2 exactly (camelCase `paymentId`, `trxId`). */

export interface TokenResponse {
  statusCode?: string;
  statusMessage?: string;
  id_token: string;
  refresh_token: string;
  expires_in: string | number;
  token_type?: string;
}

export interface CreatePaymentInput {
  /** Amount in BDT, max 2 decimals, e.g. 150 or "150.50". */
  amount: number | string;
  /** Your reference for the payer. A wallet number here is pre-filled on the bKash page. Max 255. */
  payerReference: string;
  /** Your order/invoice id. Max 255. Keep it unique per order. */
  merchantInvoiceNumber: string;
  /** Base URL. bKash calls success/failure/cancelled variants of it. */
  callbackURL: string;
  /** "sale" for normal checkout. "authorization" is for Auth & Capture products. */
  intent?: "sale" | "authorization";
  /** Aggregators only. Max 80. */
  subMerchantName?: string;
  /** Aggregators only, TLV format (e.g. MI05MID54RF09123456789). Max 255. */
  merchantAssociationInfo?: string;
}

export interface CreatePaymentResponse {
  paymentId: string;
  paymentCreateTime: string;
  transactionStatus: string;
  amount: string;
  currency: string;
  merchantInvoiceNumber: string;
  intent: string;
  bKashURL: string;
  callbackURL: string;
  successCallbackURL: string;
  failureCallbackURL: string;
  cancelledCallbackURL: string;
  signature?: string;
}

export interface ExecutePaymentResponse {
  paymentId: string;
  payerAccount?: string;
  payerReference?: string;
  paymentExecuteTime?: string;
  trxId?: string;
  merchantInvoiceNumber?: string;
  subMerchantName?: string;
  transactionStatus: string;
  payerType?: string;
  amount: string;
  currency: string;
  intent: string;
  creditedAmount?: string;
  couponAmount?: string;
  maxRefundableAmount?: string;
}

export interface QueryPaymentResponse {
  paymentId: string;
  verificationStatus?: "Complete" | "Incomplete" | string;
  payerReference?: string;
  payerAccount?: string;
  payerType?: string;
  paymentCreateTime?: string;
  paymentExecuteTime?: string;
  paymentUpdateTime?: string;
  trxId?: string;
  /** "Completed" when paid. "Initiated" after a cancelled or failed verification. */
  transactionStatus: string;
  amount: string;
  currency: string;
  intent: string;
  /** Note: Query returns `merchantInvoice`, not `merchantInvoiceNumber`. */
  merchantInvoice?: string;
  subMerchantName?: string;
  serviceFee?: string;
  creditedAmount?: string;
  couponAmount?: string;
  maxRefundableAmount?: string;
  agreementId?: string;
  agreementStatus?: string;
}

export interface SearchTransactionResponse {
  trxId: string;
  initiationTime?: string;
  completedTime?: string;
  transactionType?: string;
  payerAccount?: string;
  transactionStatus: string;
  amount: string;
  currency: string;
  organizationAccount?: string;
  serviceFee?: string;
  payerType?: string;
  creditedAmount?: string;
  couponAmount?: string;
  merchantShareAmount?: string;
  maxRefundableAmount?: string;
}

export interface RefundInput {
  paymentId: string;
  /** Original trxId of the completed payment. */
  trxId: string;
  refundAmount: number | string;
  /** Product tag. Max 255. */
  sku: string;
  /** Max 255. */
  reason: string;
}

export interface RefundResponse {
  originalTrxId: string;
  refundTrxId: string;
  refundTransactionStatus: string;
  originalTrxAmount: string;
  refundAmount: string;
  currency: string;
  completedTime: string;
  sku: string;
  reason: string;
}

export interface RefundStatusResponse {
  originalTrxId: string;
  originalTrxAmount: string;
  originalTrxCompletedTime?: string;
  refundTransactions: Array<{
    refundTrxId: string;
    refundTransactionStatus: string;
    refundAmount: string;
    completedTime: string;
  }>;
}

export interface SafeExecuteResult {
  /** True only when bKash reports transactionStatus "Completed". */
  paid: boolean;
  transactionStatus: string;
  trxId?: string;
  /** Whether the answer came from Execute or from the Query fallback. */
  source: "execute" | "query";
  response: ExecutePaymentResponse | QueryPaymentResponse;
  executeError?: string;
  nextStep: string;
}
