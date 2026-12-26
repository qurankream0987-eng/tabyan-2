import { trpcClient } from "./api";
import { authStore } from "./auth";

type Ask = (answer: (consented: boolean) => void) => void;
let host: Ask | null = null;

/** The dialog (TrainingConsentHost, mounted once in App) registers here. */
export function registerTrainingConsentHost(ask: Ask): () => void {
  host = ask;
  return () => {
    if (host === ask) host = null;
  };
}

/**
 * Asked before a recitation starts: the first time only, the student chooses whether
 * their recordings may be kept to improve the model. Either answer goes on to the
 * recitation, and a failed lookup never holds it up (nothing is kept without a yes).
 */
export async function askTrainingConsentIfNeeded(): Promise<void> {
  const ask = host;
  // A guest gave no name or age to consent with: nothing of theirs is kept, so nothing is asked.
  if (!ask || authStore.isGuest) return;
  let decided = true;
  try {
    decided = (await trpcClient.student.recitationTrainingConsent.query()).decided;
  } catch {
    return;
  }
  if (decided) return;
  const consented = await new Promise<boolean>((resolve) => ask(resolve));
  await trpcClient.student.setRecitationTrainingConsent.mutate({ consented }).catch(() => undefined);
}
