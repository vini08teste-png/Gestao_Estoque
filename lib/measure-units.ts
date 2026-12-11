/** Unidades de medida do item, como na ficha de EPI em papel. */
export const measureUnits = { UN: "Unid.", PAR: "Par", KIT: "Kit", CJ: "Conjunto", CX: "Caixa", M: "Metro" } as const;
export type MeasureUnit = keyof typeof measureUnits;
export const isMeasureUnit = (value: unknown): value is MeasureUnit => typeof value === "string" && Object.hasOwn(measureUnits, value);
export const measureUnitLabel = (value: string | null | undefined) => isMeasureUnit(value) ? measureUnits[value] : measureUnits.UN;
