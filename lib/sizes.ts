/**
 * Grades de tamanho (roupa por letra, roupa por número, calçado e luva).
 * O tamanho fica no lote do estoque: cada lote tem um único tamanho, então entrada, entrega,
 * devolução apta e transferência respeitam o tamanho sem lógica extra. "" = sem tamanho.
 */
export const sizeGrids = {
  TOP: { label: "Camisa / jaqueta", short: "Camisa / jaqueta", sizes: ["PP", "P", "M", "G", "GG", "XG", "XXG"] },
  BOTTOM_LETTER: { label: "Calça", short: "Calça (letra)", sizes: ["PP", "P", "M", "G", "GG", "XG", "XXG"] },
  BOTTOM_NUMBER: { label: "Calça", short: "Calça (número)",
    sizes: ["34", "36", "38", "40", "42", "44", "46", "48", "50", "52", "54", "56", "58", "60"] },
  SHOE: { label: "Calçado", short: "Calçado", sizes: Array.from({ length: 16 }, (_, index) => String(33 + index)) },
  GLOVE: { label: "Luva", short: "Luva", sizes: ["6", "7", "8", "9", "10", "11"] },
} as const;

export type SizeGrid = keyof typeof sizeGrids;
export const sizeGridKeys = Object.keys(sizeGrids) as SizeGrid[];

/** Campo das medidas do colaborador que corresponde a cada grade. */
export const employeeSizeFields = {
  TOP: "sizeTop",
  BOTTOM_LETTER: "sizeBottomLetter",
  BOTTOM_NUMBER: "sizeBottomNumber",
  SHOE: "sizeShoe",
  GLOVE: "sizeGlove",
} as const satisfies Record<SizeGrid, string>;

export type EmployeeSizes = { [K in (typeof employeeSizeFields)[SizeGrid]]: string };
export const employeeSizeSelect = { sizeTop: true, sizeBottomLetter: true, sizeBottomNumber: true, sizeShoe: true, sizeGlove: true } as const;

export const isSizeGrid = (value: string | null | undefined): value is SizeGrid => Boolean(value) && value! in sizeGrids;

export function gridSizes(grid: string | null | undefined): readonly string[] {
  return isSizeGrid(grid) ? sizeGrids[grid].sizes : [];
}

export const validSize = (grid: string | null | undefined, size: string) => gridSizes(grid).includes(size);

/** Tamanho do colaborador para a grade do item ("" se não informado ou item sem grade). */
export function employeeSizeFor(grid: string | null | undefined, sizes: Partial<EmployeeSizes> | null | undefined) {
  if (!isSizeGrid(grid) || !sizes) return "";
  const value = sizes[employeeSizeFields[grid]] ?? "";
  return validSize(grid, value) ? value : "";
}

/** Ordem de exibição: a da grade; tamanhos fora da grade (ex.: grade mudou) vão para o fim. */
export function sizeRank(grid: string | null | undefined, size: string) {
  if (!size) return -1;
  const index = gridSizes(grid).indexOf(size);
  return index < 0 ? 999 : index;
}

/** Nome da grade com a faixa de tamanhos: "Calça (34 a 60)". */
export const sizeGridName = (grid: SizeGrid) => `${sizeGrids[grid].label} (${sizeGrids[grid].sizes[0]} a ${sizeGrids[grid].sizes.at(-1)})`;

/** Texto curto para acompanhar o nome do item: "Tam. GG". */
export const sizeText = (size: string | null | undefined) => size ? `Tam. ${size}` : "";
export const withSize = (name: string, size: string | null | undefined) => size ? `${name} · Tam. ${size}` : name;
