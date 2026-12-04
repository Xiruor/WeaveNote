import { requireAuth } from "@/lib/auth-utils";
import { getNotesListData } from "@/lib/notes/list-cache";
import { NotesLibrary } from "@/components/notes/notes-library";

// 笔记库列表页：服务端取首屏数据（文件夹 + 笔记，短 TTL 缓存），交互由 NotesLibrary 接管
export default async function NotesPage() {
  const user = await requireAuth();
  const { folders, notes } = await getNotesListData(user.id);

  return (
    <div className="scenic-shell flex min-h-[calc(100dvh-5rem)] flex-col">
      <NotesLibrary initialFolders={folders} initialNotes={notes} />
    </div>
  );
}
