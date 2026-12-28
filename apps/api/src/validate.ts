import { z } from 'zod';

export const moodSchema = z.enum(['calm', 'happy', 'sad', 'tired', 'grateful', 'anxious']).nullable();

export const entryDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'entryDate must be YYYY-MM-DD')
  .refine((value) => {
    const [y = NaN, m = NaN, d = NaN] = value.split('-').map(Number);
    const date = new Date(Date.UTC(y, m - 1, d));
    return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
  }, 'entryDate is not a valid date');

const tagSchema = z.string().trim().min(1).max(40);

export const entryInputSchema = z.object({
  title: z.string().max(200).optional(),
  content: z.string().max(200_000).optional(),
  mood: moodSchema.optional(),
  tags: z.array(tagSchema).max(20).optional(),
  pinned: z.boolean().optional(),
  entryDate: entryDateSchema.optional(),
});

export const entryPatchSchema = z.object({
  title: z.string().max(200).optional(),
  content: z.string().max(200_000).optional(),
  mood: moodSchema.optional(),
  tags: z.array(tagSchema).max(20).optional(),
  pinned: z.boolean().optional(),
  entryDate: entryDateSchema.optional(),
  expectedUpdatedAt: z.string().max(64).optional(),
});

export const importEntrySchema = z.object({
  title: z.string().max(200).optional(),
  content: z.string().max(200_000).optional(),
  mood: moodSchema.optional(),
  tags: z.array(tagSchema).max(20).optional(),
  pinned: z.boolean().optional(),
  entryDate: entryDateSchema.optional(),
  createdAt: z.string().max(64).optional(),
  updatedAt: z.string().max(64).optional(),
});

export const importPayloadSchema = z.object({
  entries: z.array(importEntrySchema).max(5000),
});
