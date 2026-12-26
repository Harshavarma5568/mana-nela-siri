# Guest payments

The API is disabled until Razorpay credentials and GUEST_PAYMENT_SECRET
are configured. Generate the latter from 32 independent random bytes encoded
as 64 hex characters. Keep it separate from the gateway and webhook secrets.
Use the same signing key on all API replicas. Rotation invalidates issued tokens.

Set RAZORPAY_CHECKOUT_METHODS to a comma-separated subset of upi,card,netbanking
after merchant activation and Checkout method restrictions are verified.
Disable EMI and other unwanted methods at the merchant and Checkout levels.
The server checks the fetched method before allocation. It cannot control what
a separate hosted UI offers. Keep QR and links disabled until a single-obligation
contract, ownership, expiry and reconciliation are verified for those channels.

## HTTP contract

Use HTTPS. Keep credentials in memory and redact authorization headers, callback
bodies and checkout responses in logs. Configure trusted proxy handling and
shared edge rate limits for multi-replica deployments.

- GET /api/payments/capabilities returns availability flags.
- POST /api/checkout returns paymentToken and paymentTokenExpiresAt with
  a reservation when signing is configured. Capture these in the transport
  before the existing frontend decoder discards extra fields. Send the token
  as Authorization: Bearer <paymentToken> on all payment POSTs. Access ends
  24 hours after the original hold ends, allowing late verification. This
  does not extend the five-minute payment initiation window.
- POST /api/payments/initiate accepts orderId, method and key. Preserve the
  same method and key for all retries. The response includes public keyId,
  gatewayOrderId and amountPaise for [Standard Checkout](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps/).
- POST /api/payments/verify accepts orderId plus razorpayOrderId,
  razorpayPaymentId and razorpaySignature mapped from the Checkout callback.
  An uncaptured attempt returns 409 PAYMENT_NOT_CAPTURED. A failed attempt
  may retry the same session while stock is held.
- POST /api/payments/status accepts orderId and gatewayOrderId. It reads
  local state. Use the existing payment decoder and stop on reconciliation.
  Keep demo and real transports separate.

## Recovery

Only the transaction that creates the local obligation can issue the gateway
[create order request](https://razorpay.com/docs/api/orders/create/).
The payment ID is the unique receipt and encodes the method and retry binding.
If the response is lost, retry with the identical request. A single matching
receipt can restore the mapping. Missing or ambiguous results require further
lookup or operator investigation, including a crash before dispatch. Never
issue another charge to resolve ambiguity. Check unmatched receipts and
pending captures in the reconciliation queue before fulfilment.

Run the existing webhook and inventory workers separately. Webhook ownership
is checked before processing. When the webhook projection omits method, the
capture service independently fetches it for scoped sessions. An unavailable
or mismatched method requires review. No refund is initiated by these APIs.
