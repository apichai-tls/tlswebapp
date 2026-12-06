import { NextResponse } from "next/server";
import { resolveRequestUser, isAdminOrSuperadmin } from "@/lib/server-auth";
import { buildWindowsAgentScript } from "@/lib/remote-desk";

export async function POST(request: Request) {
  const { user } = await resolveRequestUser(request);
  if (!user || (!isAdminOrSuperadmin(user) && !user.permissions?.includes("settings"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const deviceToken = String(body.deviceToken || "").trim();
  const deviceName = String(body.deviceName || "TLS Branch PC").trim();
  if (!deviceToken) {
    return NextResponse.json({ error: "deviceToken is required" }, { status: 400 });
  }

  const origin = String(body.serverUrl || request.headers.get("origin") || new URL(request.url).origin);
  const script = buildWindowsAgentScript({
    serverUrl: origin,
    deviceToken,
    deviceName,
  });

  const safeFile = deviceName.replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 40) || "tls_pc";
  return new NextResponse(script, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Disposition": `attachment; filename="tls-remote-agent-${safeFile}.ps1"`,
    },
  });
}
