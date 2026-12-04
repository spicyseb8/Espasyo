import type { User } from "firebase/auth";

import { LEGAL_DOCUMENT_VERSIONS } from "../../../shared/legalDocumentVersions.mjs";
import { ProjectApiNetworkError, projectApi } from "./projectApi";

interface LegalAcceptanceResponse {
  accepted: boolean;
}

const LEGAL_ACCEPTANCE_CHECK_TIMEOUT_MS = 15_000;

export async function getLegalAcceptance(user: User): Promise<boolean> {
  const controller = new AbortController();
  const timeout = window.setTimeout(
    () => controller.abort(),
    LEGAL_ACCEPTANCE_CHECK_TIMEOUT_MS,
  );

  try {
    const response = await projectApi<{ accepted: boolean }>(
      "/client/legal-acceptance",
      { method: "GET", cache: "no-store", signal: controller.signal },
      user,
    );

    if (typeof response.accepted !== "boolean") {
      throw new Error("We could not verify your agreement. Please retry.");
    }
    return response.accepted;
  } catch (error) {
    if (controller.signal.aborted) {
      throw new ProjectApiNetworkError("The agreement check timed out.", error);
    }
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
}

export async function saveLegalAcceptance(user: User): Promise<void> {
  const response = await projectApi<LegalAcceptanceResponse>(
    "/client/legal-acceptance",
    {
      method: "POST",
      body: JSON.stringify({ accepted: true, ...LEGAL_DOCUMENT_VERSIONS }),
    },
    user,
  );

  if (response.accepted !== true) {
    throw new Error("The agreement was not confirmed as saved.");
  }
}
