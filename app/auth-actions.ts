"use server";

import { redirect } from "next/navigation";
import { clearLoginFailures, createSession, endSession, loadViewer, loginBlocked, recordLoginFailure, updatePasswordAndSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { emailAddress, validEmail, type FormResult } from "@/lib/forms";
import { hashPassword, passwordLength, validPassword, verifyPassword } from "@/lib/password";
import { passwordRule } from "@/lib/settings";

export async function login(_: FormResult, data: FormData): Promise<FormResult> {
  const email = emailAddress(data);
  const password = data.get("password");
  const error = { error: "Não foi possível entrar. Confira suas credenciais ou tente mais tarde." };
  if (!validEmail(email) || typeof password !== "string" || !password || password.length > passwordLength.max) return error;
  if (await loginBlocked(email)) return error;
  const user = await db.user.findUnique({
    where: { email },
    select: { id: true, passwordHash: true, scopes: { where: { active: true }, select: { userId: true }, take: 1 } },
  });
  const valid = await verifyPassword(password, user?.passwordHash);
  if (!valid || !user || !user.scopes.length) {
    await recordLoginFailure(email);
    return error;
  }
  if (!await createSession(user.id, user.passwordHash)) return error;
  await clearLoginFailures(email);
  redirect("/");
}

export async function logout() {
  await endSession();
  redirect("/login");
}

export async function changePassword(_: FormResult, data: FormData): Promise<FormResult> {
  const viewer = await loadViewer();
  if (!viewer) redirect("/login");
  const current = data.get("currentPassword");
  const password = data.get("password");
  const rule = await passwordRule();
  if (typeof password !== "string" || !validPassword(password, rule.min) || password !== data.get("confirmation")) {
    return { error: `Use uma senha com ${rule.text} caracteres e repita o mesmo valor no campo de confirmação.` };
  }
  if (typeof current !== "string" || !current || current.length > passwordLength.max) return { error: "Informe a senha atual." };
  if (current === password) return { error: "Escolha uma senha diferente da atual." };
  const user = await db.user.findUnique({ where: { id: viewer.id }, select: { passwordHash: true } });
  const key = `password-change:${viewer.id}`;
  if (!user || await loginBlocked(key) || !await verifyPassword(current, user.passwordHash)) {
    if (user) await recordLoginFailure(key);
    return { error: "Não foi possível confirmar a senha atual. Confira o valor ou tente mais tarde." };
  }
  await clearLoginFailures(key);
  const passwordHash = await hashPassword(password);
  if (!await updatePasswordAndSession(viewer.id, user.passwordHash, passwordHash)) {
    return { error: "A senha foi alterada em outra sessão. Entre novamente." };
  }
  redirect("/");
}
