import type { Locale } from './config';

export interface AppExtraLabels {
  trash: string;
  restore: string;
  deleteForever: string;
  emptyTrash: string;
  confirmEmptyTrash: string;
  confirmDeleteForever: string;
  trashEmpty: string;
  export: string;
  exportJson: string;
  exportMarkdown: string;
  import: string;
  importDone: string;
  importFailed: string;
  loadMore: string;
  entryDate: string;
  preview: string;
  edit: string;
  streak: string;
  thisMonth: string;
  conflict: string;
  removeTag: string;
  pinnedLabel: string;
  editorTitleLabel: string;
  editorBodyLabel: string;
  draftRestored: string;
  shortcuts: string;
  folders: string;
  newFolder: string;
  folderNamePlaceholder: string;
  renameFolder: string;
  deleteFolder: string;
  confirmDeleteFolder: string;
  uncategorized: string;
  moveToFolder: string;
  sortBy: string;
  sortUpdated: string;
  sortCreated: string;
  sortEntryDate: string;
  sortTitle: string;
  onThisDay: string;
  onThisDayEmpty: string;
  addSubfolder: string;
}

const en: AppExtraLabels = {
  trash: 'Trash',
  restore: 'Restore',
  deleteForever: 'Delete forever',
  emptyTrash: 'Empty trash',
  confirmEmptyTrash: 'Permanently delete everything in the trash? This cannot be undone.',
  confirmDeleteForever: 'Permanently delete this entry? This cannot be undone.',
  trashEmpty: 'Trash is empty',
  export: 'Export',
  exportJson: 'Export as JSON',
  exportMarkdown: 'Export as Markdown',
  import: 'Import',
  importDone: 'Imported {count} entries',
  importFailed: 'Import failed: invalid backup file',
  loadMore: 'Load more',
  entryDate: 'Date',
  preview: 'Preview',
  edit: 'Edit',
  streak: '{count}-day streak',
  thisMonth: '{count} this month',
  conflict: 'This entry was changed elsewhere — your latest version has been saved.',
  removeTag: 'Remove tag {tag}',
  pinnedLabel: 'Pinned',
  editorTitleLabel: 'Entry title',
  editorBodyLabel: 'Entry content',
  draftRestored: 'Restored an unsaved draft',
  shortcuts: '⌘/Ctrl+S save · ⌘/Ctrl+N new · ⌘/Ctrl+K search',
  folders: 'Folders',
  newFolder: 'New folder',
  folderNamePlaceholder: 'Folder name',
  renameFolder: 'Rename folder',
  deleteFolder: 'Delete folder',
  confirmDeleteFolder: 'Delete this folder? Its entries will be moved to the parent folder — nothing is deleted.',
  uncategorized: 'Uncategorized',
  moveToFolder: 'Folder',
  sortBy: 'Sort',
  sortUpdated: 'Last edited',
  sortCreated: 'Date created',
  sortEntryDate: 'Entry date',
  sortTitle: 'Title',
  onThisDay: 'On this day',
  onThisDayEmpty: 'No entries from this day in previous years',
  addSubfolder: 'Add subfolder',
};

const zhCN: AppExtraLabels = {
  trash: '回收站',
  restore: '恢复',
  deleteForever: '永久删除',
  emptyTrash: '清空回收站',
  confirmEmptyTrash: '确定永久删除回收站里的所有日记吗？此操作无法撤销。',
  confirmDeleteForever: '确定永久删除这篇日记吗？此操作无法撤销。',
  trashEmpty: '回收站是空的',
  export: '导出',
  exportJson: '导出为 JSON',
  exportMarkdown: '导出为 Markdown',
  import: '导入',
  importDone: '已导入 {count} 篇日记',
  importFailed: '导入失败：备份文件无效',
  loadMore: '加载更多',
  entryDate: '日期',
  preview: '预览',
  edit: '编辑',
  streak: '连续 {count} 天',
  thisMonth: '本月 {count} 篇',
  conflict: '这篇日记在其他地方被修改过，已用你的最新版本覆盖保存。',
  removeTag: '移除标签 {tag}',
  pinnedLabel: '已置顶',
  editorTitleLabel: '日记标题',
  editorBodyLabel: '日记正文',
  draftRestored: '已恢复未保存的草稿',
  shortcuts: '⌘/Ctrl+S 保存 · ⌘/Ctrl+N 新建 · ⌘/Ctrl+K 搜索',
  folders: '文件夹',
  newFolder: '新建文件夹',
  folderNamePlaceholder: '文件夹名称',
  renameFolder: '重命名',
  deleteFolder: '删除文件夹',
  confirmDeleteFolder: '确定删除这个文件夹吗？里面的日记和子文件夹会移到上一级，不会被删除。',
  uncategorized: '未分类',
  moveToFolder: '文件夹',
  sortBy: '排序',
  sortUpdated: '最近编辑',
  sortCreated: '创建时间',
  sortEntryDate: '条目日期',
  sortTitle: '标题',
  onThisDay: '那年今日',
  onThisDayEmpty: '往年今天还没有日记',
  addSubfolder: '新建子文件夹',
};

const zhTW: AppExtraLabels = {
  trash: '垃圾桶',
  restore: '還原',
  deleteForever: '永久刪除',
  emptyTrash: '清空垃圾桶',
  confirmEmptyTrash: '確定永久刪除垃圾桶裡的所有日記嗎？此操作無法復原。',
  confirmDeleteForever: '確定永久刪除這篇日記嗎？此操作無法復原。',
  trashEmpty: '垃圾桶是空的',
  export: '匯出',
  exportJson: '匯出為 JSON',
  exportMarkdown: '匯出為 Markdown',
  import: '匯入',
  importDone: '已匯入 {count} 篇日記',
  importFailed: '匯入失敗：備份檔案無效',
  loadMore: '載入更多',
  entryDate: '日期',
  preview: '預覽',
  edit: '編輯',
  streak: '連續 {count} 天',
  thisMonth: '本月 {count} 篇',
  conflict: '這篇日記在其他地方被修改過，已用你的最新版本覆蓋儲存。',
  removeTag: '移除標籤 {tag}',
  pinnedLabel: '已置頂',
  editorTitleLabel: '日記標題',
  editorBodyLabel: '日記內容',
  draftRestored: '已還原未儲存的草稿',
  shortcuts: '⌘/Ctrl+S 儲存 · ⌘/Ctrl+N 新增 · ⌘/Ctrl+K 搜尋',
  folders: '資料夾',
  newFolder: '新增資料夾',
  folderNamePlaceholder: '資料夾名稱',
  renameFolder: '重新命名',
  deleteFolder: '刪除資料夾',
  confirmDeleteFolder: '確定刪除這個資料夾嗎？裡面的日記和子資料夾會移到上一層，不會被刪除。',
  uncategorized: '未分類',
  moveToFolder: '資料夾',
  sortBy: '排序',
  sortUpdated: '最近編輯',
  sortCreated: '建立時間',
  sortEntryDate: '條目日期',
  sortTitle: '標題',
  onThisDay: '那年今日',
  onThisDayEmpty: '往年今天還沒有日記',
  addSubfolder: '新增子資料夾',
};

const overrides: Partial<Record<Locale, AppExtraLabels>> = {
  en,
  'zh-CN': zhCN,
  'zh-TW': zhTW,
};

export function getAppExtra(locale: Locale): AppExtraLabels {
  return overrides[locale] ?? en;
}
