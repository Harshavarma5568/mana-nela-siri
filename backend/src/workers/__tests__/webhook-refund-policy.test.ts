import test from "node:test";
import assert from "node:assert/strict";

import {
  isRefundBlockingAllocation,
  type RefundAllocationState,
} from "../webhook-refund-policy.js";

const cases: Array<{
  name: string;
  refund: RefundAllocationState;
  expected: boolean;
}> = [
  {
    name: "failed refund does not block allocation",
    refund: {
      gatewayStatus: "FAILED",
      reconciliationStatus: "PENDING_REVIEW",
    },
    expected: false,
  },
  {
    name: "pending refund blocks allocation",
    refund: {
      gatewayStatus: "PENDING",
      reconciliationStatus: "PENDING_REVIEW",
    },
    expected: true,
  },
  {
    name: "processed refund blocks allocation",
    refund: {
      gatewayStatus: "PROCESSED",
      reconciliationStatus: "PENDING_REVIEW",
    },
    expected: true,
  },
  {
    name: "manual review blocks allocation even after failed refund",
    refund: {
      gatewayStatus: "FAILED",
      reconciliationStatus: "MANUAL_REVIEW",
    },
    expected: true,
  },
  {
    name: "manual review blocks allocation for pending refund",
    refund: {
      gatewayStatus: "PENDING",
      reconciliationStatus: "MANUAL_REVIEW",
    },
    expected: true,
  },
  {
    name: "failed refund with resolved reconciliation does not block",
    refund: {
      gatewayStatus: "FAILED",
      reconciliationStatus: "RESOLVED",
    },
    expected: false,
  },
];

for (const scenario of cases) {
  test(scenario.name, () => {
    assert.equal(
      isRefundBlockingAllocation(scenario.refund),
      scenario.expected,
    );
  });
}
