import { Router, type IRouter } from "express";
import { TRPCError } from "@trpc/server";
import {
  continueGoogleAccount,
  exchangeGoogleCode,
  googleReturnUrl,
} from "@workspace/tabyan-trpc/google-identity";

const router: IRouter = Router();

function messageOf(error: unknown): string {
  if (error instanceof TRPCError) return error.message;
  return "تعذر الدخول بجوجل";
}

router.get("/auth/google/callback", async (req, res) => {
  const state = typeof req.query.state === "string" ? req.query.state : "";
  const send = (payload: Record<string, string>) => {
    res.setHeader("Cache-Control", "no-store");
    res.redirect(googleReturnUrl(state, payload));
  };
  const error = typeof req.query.error === "string" ? req.query.error : "";
  if (error) {
    send({ status: "error", message: "تم إلغاء الدخول بجوجل" });
    return;
  }
  const code = typeof req.query.code === "string" ? req.query.code : "";
  if (!code || !/^(web|app)\.[A-Za-z0-9-]{8,80}$/.test(state)) {
    send({ status: "error", message: "تعذر تأكيد حساب جوجل" });
    return;
  }
  try {
    const result = await continueGoogleAccount(await exchangeGoogleCode(code));
    if (result.status === "login") {
      send({ status: "login", token: result.token, role: result.role, name: result.name });
      return;
    }
    if (result.status === "existing") {
      send({ status: "existing", message: result.message });
      return;
    }
    send({
      status: "complete",
      ticket: result.ticket,
      name: result.fullName,
      email: result.email,
    });
  } catch (caught) {
    send({ status: "error", message: messageOf(caught) });
  }
});

export default router;
