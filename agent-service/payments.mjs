export async function handlePaymentWebhook(_request,env) {
  // PAYMENT INTEGRATION POINT
  // When PAYMENT_PROVIDER is configured, verify the provider signature against
  // the raw request body. Map the verified product to grantCredits and/or
  // grantAnimationAccess. Use the provider's event ID as the idempotent reference.
  const error = env.PAYMENT_PROVIDER ? 'Payment provider integration not implemented' : 'Payments not configured';
  return Response.json({error},{status:501,headers:{'Cache-Control':'no-store'}});
}
