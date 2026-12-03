export const LEGAL_ACCEPTANCE_UNAVAILABLE_MESSAGE =
  "We couldn't verify your agreement status. Check your connection and try again.";

export async function runLegalAcceptanceCheck(verify, handlers) {
  let accepted;
  try {
    accepted = await verify();
  } catch (error) {
    const status = error && typeof error === "object" && "status" in error
      ? error.status
      : undefined;
    if (status === 401 || status === 403) {
      await handlers.onUnauthorized(error);
      return { status: "unauthorized" };
    }
    await handlers.onUnavailable(error);
    return { status: "unavailable" };
  }

  if (accepted) {
    await handlers.onAccepted();
    return { status: "accepted" };
  }

  await handlers.onNotAccepted();
  return { status: "required" };
}

export function writeLegalAcceptanceCache(storage, email, versions) {
  const normalizedEmail = email.trim().toLowerCase();
  if (!normalizedEmail) return;

  storage.setItem(
    "espasyo.legal-acceptance",
    JSON.stringify({
      email: normalizedEmail,
      termsVersion: versions.termsVersion,
      privacyPolicyVersion: versions.privacyPolicyVersion,
    }),
  );
}
