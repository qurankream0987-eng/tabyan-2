import { useEffect, useRef, useState } from "react";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { registerTrainingConsentHost } from "@/lib/recitation-training-consent";

const POINTS = [
  "يُحفظ صوت تسميعك على خوادم تبيان، ويُستخدم فقط لتحسين دقة التعرّف على التلاوة.",
  "لا يُنشر التسجيل ولا يُعطى لأي جهة خارج فريق تبيان.",
  "يمكنك إيقاف ذلك في أي وقت من «حسابي»، فتُحذف تسجيلاتك المحفوظة خلال ساعة.",
  "رفضك لا يغيّر شيئاً في التسميع.",
];

/** The one consent dialog; askTrainingConsentIfNeeded opens it and waits for the answer. */
export function TrainingConsentHost() {
  const [open, setOpen] = useState(false);
  const answerRef = useRef<((consented: boolean) => void) | null>(null);

  useEffect(() => registerTrainingConsentHost((answer) => {
    answerRef.current = answer;
    setOpen(true);
  }), []);

  const decide = (consented: boolean) => {
    const answer = answerRef.current;
    answerRef.current = null;
    setOpen(false);
    answer?.(consented);
  };

  return (
    <AlertDialog open={open} onOpenChange={(next) => { if (!next) decide(false); }}>
      <AlertDialogContent dir="rtl" data-testid="dialog-training-consent">
        <AlertDialogHeader className="text-right">
          <AlertDialogTitle className="font-readex text-right text-primary">ساعدنا نحسّن التسميع</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="font-readex text-right leading-7 text-sm">
              <p className="font-bold text-foreground">هل تسمح بحفظ تسجيلات تسميعك لنُدرّب نظام التعرّف على التلاوة فيصبح أدق مع الطلاب؟</p>
              <ul className="mt-2 space-y-1 list-disc pr-5 text-muted-foreground">
                {POINTS.map((point) => <li key={point}>{point}</li>)}
              </ul>
              <p className="mt-3 font-bold text-foreground">إن كان عمرك أقل من 18 سنة، فاطلب من وليّ أمرك أن يقرّر.</p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2 sm:flex-row-reverse sm:justify-start">
          <button type="button" onClick={() => decide(true)} data-testid="button-training-consent-accept"
            className="rounded-full bg-primary px-6 py-2.5 font-readex text-sm font-bold text-primary-foreground transition hover:opacity-90">
            أوافق
          </button>
          <button type="button" onClick={() => decide(false)} data-testid="button-training-consent-decline"
            className="rounded-full border border-border px-6 py-2.5 font-readex text-sm font-bold text-primary transition hover:bg-muted">
            لا، شكراً
          </button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
