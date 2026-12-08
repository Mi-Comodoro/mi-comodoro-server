/** Marca de orden de bytes UTF-8: hace que Excel abra el archivo con los acentos bien */
export const CSV_BOM = '﻿';

const CSV_EOL = '\r\n';
const FORMULA_PREFIXES = new Set(['=', '+', '-', '@', '\t', '\r']);

export type CsvCell = string | number | boolean | Date | null | undefined;

/**
 * Convierte un valor en una celda CSV segura.
 * - Los textos que empiezan con `=`, `+`, `-`, `@`, tab o retorno se prefijan con
 *   apóstrofo para que Excel o Sheets no los ejecuten como fórmula.
 * - Se entrecomilla (y se duplican las comillas) si hay comas, comillas o saltos de línea.
 * - Los números y fechas no se prefijan: los números negativos son datos legítimos.
 */
export const escapeCsvCell = (value: CsvCell): string => {
  if (value === null || value === undefined) return '';

  let text: string;
  if (value instanceof Date) {
    text = Number.isNaN(value.getTime()) ? '' : value.toISOString();
  } else if (typeof value === 'string') {
    text = FORMULA_PREFIXES.has(value.charAt(0)) ? `'${value}` : value;
  } else {
    text = String(value);
  }

  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** Una fila CSV terminada en salto de línea */
export const buildCsvRow = (cells: readonly CsvCell[]): string =>
  cells.map(escapeCsvCell).join(',') + CSV_EOL;

/** Documento CSV completo con BOM y cabeceras (también cuando no hay filas) */
export const buildCsv = (headers: readonly string[], rows: readonly (readonly CsvCell[])[]) =>
  CSV_BOM + buildCsvRow(headers) + rows.map(buildCsvRow).join('');
