import { z } from 'zod';

export const moodSchema = z.enum(['calm', 'happy', 'sad', 'tired', 'grateful', 'anxious']).nullable();

export const entryInputSchema = z.object({
  title: z.string().max(200).optional(),
  content: z.string().max(200_000).optional(),
  mood: moodSchema.optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  pinned: z.boolean().optional(),
});

export const entryPatchSchema = z.object({
  title: z.string().max(200).optional(),
  content: z.string().max(200_000).optional(),
  mood: moodSchema.optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  pinned: z.boolean().optional(),
});
