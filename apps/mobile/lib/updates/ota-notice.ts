export type OtaNoticeInput = {
  enabled: boolean;
  platform: string;
  splashVisible: boolean;
  dismissed: boolean;
  downloading: boolean;
  pending: boolean;
};

/** A downloaded update waits for an explicit restart. The splash and a dismissal hide it. */
export function otaNoticeState(input: OtaNoticeInput): "hidden" | "downloading" | "ready" {
  if (!input.enabled || input.platform === "web" || input.splashVisible || input.dismissed) return "hidden";
  if (input.pending) return "ready";
  if (input.downloading) return "downloading";
  return "hidden";
}
