// Shared plumbing for calling Google from the browser: the short-lived access
// token (handed out by /api/google/token) and an authenticated fetch.

export type GoogleFeature = "drive" | "health";

const SERVICE_NAME: Record<GoogleFeature, string> = {
  drive: "Google Drive",
  health: "Google Health",
};

export class GoogleApiError extends Error {
  constructor(
    public code: "not_connected" | "offline" | "api_error",
    message: string,
    /** For api_error: the HTTP status and Google's machine-readable reason, when given. */
    public status?: number,
    public reason?: string
  ) {
    super(message);
    this.name = "GoogleApiError";
  }
}

interface GoogleAccess {
  token: string;
  drive: boolean;
  health: boolean;
  expiresAt: number;
}

let access: GoogleAccess | null = null;

async function getAccess(feature: GoogleFeature): Promise<GoogleAccess> {
  // A cached token without this feature may be out of date: the feature can
  // have been connected since, in another tab. Ask the server again.
  if (access && access[feature] && Date.now() < access.expiresAt - 60_000) {
    return access;
  }

  let response: Response;
  try {
    response = await fetch("/api/google/token", { method: "POST" });
  } catch {
    throw new GoogleApiError("offline", "Can't reach the server. Check your connection.");
  }

  if (response.status === 401) {
    access = null;
    throw new GoogleApiError("not_connected", "Google is not connected.");
  }
  if (!response.ok) {
    throw new GoogleApiError("api_error", "Couldn't get access to Google.", response.status);
  }

  const body: {
    accessToken: string;
    expiresIn: number;
    drive: boolean;
    health: boolean;
  } = await response.json();
  access = {
    token: body.accessToken,
    drive: body.drive,
    health: body.health,
    expiresAt: Date.now() + body.expiresIn * 1000,
  };
  return access;
}

/** Forget the cached token, for example after disconnecting. */
export function clearGoogleAccess(): void {
  access = null;
}

interface GoogleErrorBody {
  error?: {
    message?: string;
    status?: string;
    details?: { reason?: string }[];
  };
}

/** Calls a Google API with the user's token. Throws GoogleApiError on any failure. */
export async function googleFetch(
  feature: GoogleFeature,
  url: string,
  init: RequestInit = {}
): Promise<Response> {
  const service = SERVICE_NAME[feature];

  for (let attempt = 0; ; attempt++) {
    const current = await getAccess(feature);
    if (!current[feature]) {
      throw new GoogleApiError("not_connected", `${service} is not connected.`);
    }

    let response: Response;
    try {
      response = await fetch(url, {
        ...init,
        headers: { ...init.headers, Authorization: `Bearer ${current.token}` },
      });
    } catch {
      throw new GoogleApiError("offline", `Can't reach ${service}. Check your connection.`);
    }

    // The cached token was rejected: get a fresh one and try once more.
    if (response.status === 401 && attempt === 0) {
      access = null;
      continue;
    }
    if (!response.ok) {
      // Google's own message is the useful one here, for example when the
      // API is not enabled in the Cloud project.
      const body: GoogleErrorBody = await response.json().catch(() => ({}));
      const detail = body.error?.message;
      const reason =
        body.error?.details?.find((entry) => entry.reason)?.reason ?? body.error?.status;
      throw new GoogleApiError(
        "api_error",
        `${service} error ${response.status}${detail ? `: ${detail}` : ""}`,
        response.status,
        reason
      );
    }
    return response;
  }
}
