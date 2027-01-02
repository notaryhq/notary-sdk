// SPDX-License-Identifier: Apache-2.0

export const responseCodes = {
  400: ["invalid_request"],
  401: ["unauthorized"],
  403: ["forbidden"],
  404: ["not_found"],
  409: ["idempotency_conflict"],
  412: ["notice_required", "stale_cart"],
  413: ["payload_too_large"],
  415: ["unsupported_media_type"],
  429: ["rate_limited"],
  503: ["unavailable", "kms_unavailable"],
} as const;

export type NotaryErrorCode =
  | (typeof responseCodes)[keyof typeof responseCodes][number]
  | "invalid_configuration" | "invalid_response" | "http_error"
  | "redirect_refused" | "timeout" | "network_error";

export class NotaryError extends Error {
  constructor(readonly status: number, readonly code: NotaryErrorCode) {
    super(code);
    this.name = "NotaryError";
  }
}

export function httpError(status: number, body: unknown): NotaryError {
  const codes: readonly string[] = responseCodes[status as keyof typeof responseCodes] ?? [];
  const value = body && typeof body === "object" && "error" in body ? body.error : undefined;
  const code = typeof value === "string" && codes.includes(value) ? value as NotaryErrorCode : codes[0];
  return new NotaryError(status, (code as NotaryErrorCode | undefined) ?? "http_error");
}
