export const LEGAL_ACCEPTANCE_UNAVAILABLE_MESSAGE: string;

export type LegalAcceptanceCheckOutcome =
  | { status: "accepted" }
  | { status: "required" }
  | { status: "unavailable" }
  | { status: "unauthorized" };

export interface LegalAcceptanceCheckHandlers {
  onAccepted: () => void | Promise<void>;
  onNotAccepted: () => void | Promise<void>;
  onUnavailable: (error: unknown) => void | Promise<void>;
  onUnauthorized: (error: unknown) => void | Promise<void>;
}

export function runLegalAcceptanceCheck(
  verify: () => Promise<boolean>,
  handlers: LegalAcceptanceCheckHandlers,
): Promise<LegalAcceptanceCheckOutcome>;

export function writeLegalAcceptanceCache(
  storage: Pick<Storage, "setItem">,
  email: string,
  versions: { termsVersion: string; privacyPolicyVersion: string },
): void;
