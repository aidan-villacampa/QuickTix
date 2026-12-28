import {
  TIXFIX_JSON_CONTENT_TYPE,
  TIXFIX_MAX_REQUEST_BODY_BYTES,
} from "../shared/tixFixConstants";
import { TixFixError } from "../shared/TixFixError";
import { tixFixRequireRecord } from "./tixFixValidation";

/**
 * Reads a bounded JSON object. Requiring the JSON content type also stops
 * plain cross-site form posts, because browsers must preflight it.
 */
export async function tixFixReadJsonBody(
  request: Request,
): Promise<Record<string, unknown>> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith(TIXFIX_JSON_CONTENT_TYPE)) {
    throw new TixFixError(
      "unsupported_media_type",
      `Content-Type must be ${TIXFIX_JSON_CONTENT_TYPE}`,
    );
  }
  const text = await readBoundedText(request);
  return tixFixRequireRecord(parseJson(text), "request body");
}

export function tixFixPayloadTooLargeError(): TixFixError {
  return new TixFixError(
    "payload_too_large",
    `The request body must be at most ${TIXFIX_MAX_REQUEST_BODY_BYTES} bytes`,
  );
}

async function readBoundedText(request: Request): Promise<string> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let receivedBytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    receivedBytes += value.byteLength;
    if (receivedBytes > TIXFIX_MAX_REQUEST_BODY_BYTES) {
      await reader.cancel();
      throw tixFixPayloadTooLargeError();
    }
    text += decoder.decode(value, { stream: true });
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw new TixFixError("invalid_input", "The request body is not JSON", {
      cause,
    });
  }
}
