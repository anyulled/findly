export function bufferChannel(
  id: string, name = id, service = "linkedin", organizationId = "org-1", details: Record<string, unknown> = {},
) {
  return { id, name, service, organizationId, type: "profile", serviceId: `external-${id}`, isDisconnected: false, postingSchedule: [], ...details };
}

export function bufferDirectoryResponse(init?: RequestInit, channelId = "channel") {
  const { query } = JSON.parse(String(init?.body));
  if (query.includes("organizations")) {
    return Response.json({ data: { account: { organizations: [{ id: "org-1", name: "Buffer Organization" }] } } });
  }
  if (query.includes("GetChannels")) {
    return Response.json({ data: { channels: [bufferChannel(channelId)] } });
  }
  return null;
}
