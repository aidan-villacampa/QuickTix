import {
  QUICKTIX_JSON_CONTENT_TYPE,
  QUICKTIX_MAX_REQUEST_BODY_BYTES,
} from "../shared/quickTixConstants";
import { QuickTixError } from "../shared/QuickTixError";
import { quickTixRequireRecord } from "./quickTixValidation";

/**
 * Reads a bounded JSON object. Requiring the JSON content type also stops
 * plain cross-site form posts, because browsers must preflight it.
 */
export async function quickTixReadJsonBody(
  request: Request,
): Promise<Record<string, unknown>> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith(QUICKTIX_JSON_CONTENT_TYPE)) {
    throw new QuickTixError(
      "unsupported_media_type",
      `Content-Type must be ${QUICKTIX_JSON_CONTENT_TYPE}`,
    );
  }
  const text = await readBoundedText(request);
  return quickTixRequireRecord(parseJson(text), "request body");
}

export function quickTixPayloadTooLargeError(): QuickTixError {
  return new QuickTixError(
    "payload_too_large",
    `The request body must be at most ${QUICKTIX_MAX_REQUEST_BODY_BYTES} bytes`,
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
    if (receivedBytes > QUICKTIX_MAX_REQUEST_BODY_BYTES) {
      await reader.cancel();
      throw quickTixPayloadTooLargeError();
    }
    text += decoder.decode(value, { stream: true });
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw new QuickTixError("invalid_input", "The request body is not JSON", {
      cause,
    });
  }
}
