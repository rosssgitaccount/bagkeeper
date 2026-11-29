import { DEFAULT_LABEL_FORMAT } from '../db/types';

export const LABEL_FORMATS: { value: string; example: string }[] = [
  { value: 'B{box}-R{row}-{pos2}', example: 'B1-R2-07' },
  { value: '{box}-{row}-{pos2}', example: '1-2-07' },
  { value: 'B{box}R{row}-{pos2}', example: 'B1R2-07' },
  { value: '{box}.{row}.{pos2}', example: '1.2.07' },
  { value: 'B{box}-R{row}-{pos3}', example: 'B1-R2-007' },
];

/**
 * Formats a bag label. Tokens: {box}, {row}, {pos} (unpadded), {pos2}, {pos3} (zero padded).
 */
export function formatLabel(format: string | undefined, box: number, row: number, position: number): string {
  const f = format && validLabelFormat(format) ? format : DEFAULT_LABEL_FORMAT;
  return f
    .replace(/\{box\}/g, String(box))
    .replace(/\{row\}/g, String(row))
    .replace(/\{pos3\}/g, String(position).padStart(3, '0'))
    .replace(/\{pos2\}/g, String(position).padStart(2, '0'))
    .replace(/\{pos\}/g, String(position));
}

/** A format must contain the box, row and a position token so labels stay unique. */
export function validLabelFormat(format: string): boolean {
  return format.includes('{box}') && format.includes('{row}') && /\{pos[23]?\}/.test(format) && format.length <= 40;
}

/** Normalizes a label for lookups (case-insensitive, ignores surrounding whitespace). */
export function normalizeLabel(label: string): string {
  return label.trim().toUpperCase();
}

/** Meta key: bag labels printed ahead of time, so imports that open those bags skip printing them. */
export const PREPRINTED_KEY = 'preprintedLabels';
