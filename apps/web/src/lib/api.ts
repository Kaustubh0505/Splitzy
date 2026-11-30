const pendingWrites = new Map<string, string>();
let refreshPromise: Promise<Response> | null = null;
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export async function api<T = any>(
  path: string,
  options: RequestInit = {},
  retry = true,
): Promise<T> {
  const headers = new Headers(options.headers);
  const signature =
    options.method &&
    !["GET", "HEAD"].includes(options.method) &&
    !path.startsWith("/auth/")
      ? options.method + ":" + path + ":" + String(options.body ?? "")
      : undefined;
  if (options.body && !headers.has("Content-Type"))
    headers.set("Content-Type", "application/json");
  if (
    options.method &&
    !["GET", "HEAD"].includes(options.method) &&
    !headers.has("Idempotency-Key")
  )
    headers.set(
      "Idempotency-Key",
      (signature ? pendingWrites.get(signature) : undefined) ??
        crypto.randomUUID(),
    );
  if (signature) pendingWrites.set(signature, headers.get("Idempotency-Key")!);
  const response = await fetch("/api/v1" + path, {
    ...options,
    headers,
    credentials: "same-origin",
  });
  if (
    response.status === 401 &&
    retry &&
    !path.startsWith("/auth/login") &&
    !path.startsWith("/auth/register") &&
    !path.startsWith("/auth/refresh")
  ) {
    refreshPromise ??= fetch("/api/v1/auth/refresh", {
      method: "POST",
      credentials: "same-origin",
    }).finally(() => {
      refreshPromise = null;
    });
    const refreshed = await refreshPromise;
    if (refreshed.ok) return api(path, { ...options, headers }, false);
  }
  const data = await response.json().catch(() => ({
    error: {
      message: "The server returned an unexpected response. Please try again.",
    },
  }));
  if (
    signature &&
    (response.ok || (response.status >= 400 && response.status < 500)) &&
    pendingWrites.get(signature) === headers.get("Idempotency-Key")
  )
    pendingWrites.delete(signature);
  if (!response.ok)
    throw new ApiError(
      data.error?.message ?? "Something went wrong.",
      response.status,
    );
  return data;
}
export const json = (data: unknown) => JSON.stringify(data);
export const money = (n: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: n % 100 ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(n / 100);
export const dateLabel = (s: string) =>
  new Date(s + "T12:00:00Z").toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    timeZone: "Asia/Kolkata",
  });
export function today(timezone = "Asia/Kolkata") {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  return ["year", "month", "day"]
    .map((t) => parts.find((p) => p.type === t)?.value)
    .join("-");
}
