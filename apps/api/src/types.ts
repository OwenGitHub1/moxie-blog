export type Mood = 'calm' | 'happy' | 'sad' | 'tired' | 'grateful' | 'anxious' | null;

export interface Entry {
  id: number;
  userId: string;
  title: string;
  content: string;
  mood: Mood;
  tags: string[];
  pinned: boolean;
  entryDate: string;
  folderId: number | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface Folder {
  id: number;
  name: string;
  parentId: number | null;
  count: number;
  totalCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface EntryInput {
  title?: string;
  content?: string;
  mood?: Mood;
  tags?: string[];
  pinned?: boolean;
  entryDate?: string;
  folderId?: number | null;
}

export interface EntryPatch {
  title?: string;
  content?: string;
  mood?: Mood;
  tags?: string[];
  pinned?: boolean;
  entryDate?: string;
  folderId?: number | null;
  /** Optimistic concurrency: the updatedAt the client last saw. */
  expectedUpdatedAt?: string;
}

export type UpdateResult =
  | { status: 'ok'; entry: Entry }
  | { status: 'not_found' }
  | { status: 'conflict'; entry: Entry };
