import { createHash } from "node:crypto";

export type JsonPrimitive = null | boolean | number | string;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

function assertWellFormedUnicode(value: string, path: string): void {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) throw new TypeError(`Invalid Unicode at ${path}`);
      index += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      throw new TypeError(`Invalid Unicode at ${path}`);
    }
  }
}

function serialize(value: unknown, path: string, ancestors: Set<object>): string {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "string") {
    assertWellFormedUnicode(value, path);
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError(`Non-finite number at ${path}`);
    const encoded = JSON.stringify(value);
    if (encoded === undefined) throw new TypeError(`Non-JSON number at ${path}`);
    return encoded;
  }
  if (typeof value !== "object" || value === undefined) throw new TypeError(`Non-JSON value at ${path}`);

  const object = value as object;
  if (ancestors.has(object)) throw new TypeError(`Circular value at ${path}`);
  ancestors.add(object);
  try {
    if (Array.isArray(value)) {
      if (Object.getOwnPropertySymbols(value).length > 0) throw new TypeError(`Symbol property at ${path}`);
      const parts: string[] = [];
      for (let index = 0; index < value.length; index += 1) {
        if (!Object.prototype.hasOwnProperty.call(value, index)) throw new TypeError(`Sparse array at ${path}/${index}`);
        parts.push(serialize(value[index], `${path}/${index}`, ancestors));
      }
      const ownKeys = Object.keys(value);
      if (ownKeys.length !== value.length || ownKeys.some((key, index) => key !== String(index))) {
        throw new TypeError(`Non-index array property at ${path}`);
      }
      if (Reflect.ownKeys(value).length !== value.length + 1) throw new TypeError(`Non-index array property at ${path}`);
      return `[${parts.join(",")}]`;
    }

    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) throw new TypeError(`Non-plain object at ${path}`);
    if (Object.getOwnPropertySymbols(value).length > 0) throw new TypeError(`Symbol property at ${path}`);
    const keys = Object.keys(value as Record<string, unknown>).sort();
    const descriptors = Object.getOwnPropertyDescriptors(value);
    const parts = keys.map((key) => {
      assertWellFormedUnicode(key, `${path}/<key>`);
      const descriptor = descriptors[key];
      if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) throw new TypeError(`Non-data property at ${path}/${key}`);
      return `${JSON.stringify(key)}:${serialize(descriptor.value, `${path}/${key}`, ancestors)}`;
    });
    if (Reflect.ownKeys(value).length !== keys.length) throw new TypeError(`Non-enumerable property at ${path}`);
    return `{${parts.join(",")}}`;
  } finally {
    ancestors.delete(object);
  }
}

/** JSON Canonicalization Scheme (RFC 8785) for JSON values, with strict rejection of non-JSON JS values. */
export function canonicalizeJson(value: unknown): string {
  return serialize(value, "", new Set());
}

export function canonicalDigest(value: unknown): string {
  const digest = createHash("sha256").update(canonicalizeJson(value), "utf8").digest("hex");
  return `sha256:${digest}`;
}
