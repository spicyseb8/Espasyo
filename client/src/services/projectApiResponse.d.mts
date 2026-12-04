export class ProjectApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number);
}

export class ProjectApiNetworkError extends Error {
  readonly originalError?: unknown;
  constructor(message: string, originalError?: unknown);
}

export function fetchProjectApi(url: string, init?: RequestInit): Promise<Response>;
export function parseProjectApiJson<T>(response: Response): Promise<T>;
