import { eq, isNull, or, and, sql } from "drizzle-orm";
import { schedule } from "node-cron";
import { db, recitationTrainingConsents, students } from "@workspace/db";
import { recitationTrainingPrefix } from "@workspace/tabyan-trpc/recitation-contract";
import { logger } from "../lib/logger";
import { ObjectNotFoundError } from "../storage/objectStorage";
import { objectStorageService } from "../storage/objectStorageRuntime";

/**
 * Removes training recordings the student no longer allows: after a withdrawal
 * (consented=false) or once the account is gone. A withdrawal is marked purged
 * so it is not listed again; a deleted account's consent row is removed.
 */
export async function runRecitationTrainingCleanup(now = new Date()): Promise<void> {
  try {
    const rows = await db
      .select({ studentId: recitationTrainingConsents.studentId, consented: recitationTrainingConsents.consented, exists: sql<boolean>`${students.userId} is not null` })
      .from(recitationTrainingConsents)
      .leftJoin(students, eq(students.userId, recitationTrainingConsents.studentId))
      .where(and(
        isNull(recitationTrainingConsents.purgedAt),
        or(eq(recitationTrainingConsents.consented, false), isNull(students.userId)),
      ));
    for (const row of rows) {
      try {
        const entries = await objectStorageService.listPrivateObjects(recitationTrainingPrefix(row.studentId));
        for (const entry of entries) {
          try {
            await objectStorageService.deleteObjectEntity(entry.objectPath);
          } catch (error) {
            if (!(error instanceof ObjectNotFoundError)) throw error;
          }
        }
        if (row.exists) {
          await db.update(recitationTrainingConsents).set({ purgedAt: now })
            .where(and(eq(recitationTrainingConsents.studentId, row.studentId), eq(recitationTrainingConsents.consented, false)));
        } else {
          await db.delete(recitationTrainingConsents).where(eq(recitationTrainingConsents.studentId, row.studentId));
        }
        if (entries.length) logger.info({ files: entries.length, accountDeleted: !row.exists }, "recitation training recordings deleted");
      } catch (error) {
        // Left unpurged: the next run tries again.
        logger.warn({ err: error }, "recitation training recordings were not deleted");
      }
    }
  } catch (error) {
    logger.error({ err: error }, "recitation training cleanup failed");
  }
}

export function startRecitationTrainingCleanupScheduler(): void {
  schedule("41 * * * *", () => {
    void runRecitationTrainingCleanup();
  });
  logger.info("recitation training cleanup scheduler started (cron: hourly)");
}
