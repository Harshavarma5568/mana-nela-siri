export interface RefundAllocationState {
  gatewayStatus: "PENDING" | "PROCESSED" | "FAILED";
  reconciliationStatus: string;
}

export function isRefundBlockingAllocation(
  refund: RefundAllocationState,
): boolean {
  return (
    refund.gatewayStatus === "PENDING" ||
    refund.gatewayStatus === "PROCESSED" ||
    refund.reconciliationStatus === "MANUAL_REVIEW"
  );
}
