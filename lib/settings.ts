import "server-only";
import { cache } from "react";
import { db } from "./db";
import { passwordLength } from "./password";

/**
 * Regras do sistema que o administrador ajusta na tela (Empresa → Regras de acesso).
 * Valem para TSA e TSA Lynx, porque a mesma conta pode ter acesso às duas empresas.
 * Sem registro salvo, valem os padrões abaixo (os mesmos que eram fixos no código).
 */
export const settingRules = {
  loginLimit: { label: "Tentativas de login erradas antes do bloqueio", unit: "tentativas", min: 3, max: 50, fallback: 10 },
  loginWindowMinutes: { label: "Tempo de bloqueio após errar a senha", unit: "minutos", min: 5, max: 1440, fallback: 15 },
  sessionHours: { label: "Tempo de sessão (administrador, gestor e R.O.)", unit: "horas", min: 1, max: 72, fallback: 12 },
  employeeSessionDays: { label: "Tempo de sessão do colaborador", unit: "dias", min: 1, max: 30, fallback: 7 },
  passwordMin: { label: "Tamanho mínimo da senha", unit: "caracteres", min: 6, max: 32, fallback: 6 },
} as const;

export type SettingKey = keyof typeof settingRules;
export type SystemSettings = Record<SettingKey, number>;

export const settingKeys = Object.keys(settingRules) as SettingKey[];
export const defaultSettings = Object.fromEntries(settingKeys.map((key) => [key, settingRules[key].fallback])) as SystemSettings;

export const systemSettings = cache(async (): Promise<SystemSettings> => {
  const row = await db.systemSettings.findUnique({ where: { id: "sistema" } });
  if (!row) return defaultSettings;
  return Object.fromEntries(settingKeys.map((key) => [key, row[key]])) as SystemSettings;
});

/** Mínimo padrão de estoque (por empresa): vale para itens sem mínimo no contrato nem na unidade. */
export const stockMinimumRule = { label: "Estoque mínimo padrão", unit: "unidades", min: 0, max: 1_000_000, fallback: 5 } as const;

/** Regra de senha em uso: mínimo definido pelo administrador, máximo fixo. */
export async function passwordRule() {
  const min = (await systemSettings()).passwordMin;
  return { min, max: passwordLength.max, text: `${min} a ${passwordLength.max}` };
}
