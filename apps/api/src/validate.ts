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
const folderIdSchema = z.number().int().positive().nullable();

export const entryInputSchema = z.object({
  title: z.string().max(200).optional(),
  content: z.string().max(200_000).optional(),
  mood: moodSchema.optional(),
  tags: z.array(tagSchema).max(20).optional(),
  pinned: z.boolean().optional(),
  entryDate: entryDateSchema.optional(),
  folderId: folderIdSchema.optional(),
});

export const entryPatchSchema = z.object({
  title: z.string().max(200).optional(),
  content: z.string().max(200_000).optional(),
  mood: moodSchema.optional(),
  tags: z.array(tagSchema).max(20).optional(),
  pinned: z.boolean().optional(),
  entryDate: entryDateSchema.optional(),
  folderId: folderIdSchema.optional(),
  expectedUpdatedAt: z.string().max(64).optional(),
});

export const folderInputSchema = z.object({
  name: z.string().trim().min(1, 'Folder name is required').max(80),
  parentId: z.number().int().positive().nullable().optional(),
});

export const folderPatchSchema = z.object({
  name: z.string().trim().min(1, 'Folder name is required').max(80).optional(),
  parentId: z.number().int().positive().nullable().optional(),
});

export const importEntrySchema = z.object({
  title: z.string().max(200).optional(),
  content: z.string().max(200_000).optional(),
  mood: moodSchema.optional(),
  tags: z.array(tagSchema).max(20).optional(),
  pinned: z.boolean().optional(),
  entryDate: entryDateSchema.optional(),
  folderId: z.number().int().positive().nullable().optional(),
  createdAt: z.string().max(64).optional(),
  updatedAt: z.string().max(64).optional(),
});

export const importFolderSchema = z.object({
  id: z.number().int().positive(),
  name: z.string().trim().min(1).max(80),
  parentId: z.number().int().positive().nullable().optional(),
});

export const importPayloadSchema = z.object({
  folders: z.array(importFolderSchema).max(2000).optional(),
  entries: z.array(importEntrySchema).max(5000),
});
