import { getDB } from './index';
import type { Lesson } from '@/types/models';

export async function putLesson(lesson: Lesson): Promise<void> {
  const db = await getDB();
  await db.put('lessons', lesson);
}

export async function getLesson(id: string): Promise<Lesson | undefined> {
  const db = await getDB();
  return db.get('lessons', id);
}

export async function getAllLessons(): Promise<Lesson[]> {
  const db = await getDB();
  return db.getAll('lessons');
}

/** 只要 id：每次回前台都要扫一遍的地方用它，不必把上百课的句子全读出来。 */
export async function getAllLessonIds(): Promise<string[]> {
  const db = await getDB();
  return (await db.getAllKeys('lessons')) as string[];
}

export async function deleteLesson(id: string): Promise<void> {
  const db = await getDB();
  await db.delete('lessons', id);
}
