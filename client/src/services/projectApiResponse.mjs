export class ProjectApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "ProjectApiError";
    this.status = status;
  }
}

export class ProjectApiNetworkError extends Error {
  constructor(message, originalError) {
    super(message);
    this.name = "ProjectApiNetworkError";
    this.originalError = originalError;
  }
}

export async function fetchProjectApi(url, init) {
  try {
    return await fetch(url, init);
  } catch (error) {
    throw new ProjectApiNetworkError("Unable to reach the project server.", error);
  }
}

export async function parseProjectApiJson(response) {
  let result;
  try {
    result = await response.json();
  } catch {
    const message = !response.ok
      ? response.statusText || `The project request failed with status ${response.status}.`
      : "The project server returned an invalid response.";
    throw new ProjectApiError(message, response.status);
  }

  if (!result || typeof result !== "object") {
    throw new ProjectApiError(
      !response.ok
        ? `The project request failed with status ${response.status}.`
        : "The project server returned an invalid response.",
      response.status,
    );
  }

  if (!response.ok || result.success === false) {
    throw new ProjectApiError(
      result.message || "The project request failed.",
      response.status,
    );
  }
  return result;
}
