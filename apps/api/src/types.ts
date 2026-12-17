export type Mood = 'calm' | 'happy' | 'sad' | 'tired' | 'grateful' | 'anxious' | null;

export interface Entry {
  id: number;
  userId: string;
  title: string;
  content: string;
  mood: Mood;
  tags: string[];
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface EntryInput {
  title?: string;
  content?: string;
  mood?: Mood;
  tags?: string[];
  pinned?: boolean;
}

export interface EntryPatch {
  title?: string;
  content?: string;
  mood?: Mood;
  tags?: string[];
  pinned?: boolean;
}
