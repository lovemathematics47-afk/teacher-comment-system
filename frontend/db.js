// IndexedDB管理クラス
class CommentDB {
  constructor() {
    this.dbName = 'TeacherCommentDB';
    this.version = 1;
    this.db = null;
  }

  // データベース初期化
  async init() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(this.dbName, this.version);

      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        this.db = request.result;
        resolve(this.db);
      };

      request.onupgradeneeded = (event) => {
        const db = event.target.result;

        // commentsストア作成
        if (!db.objectStoreNames.contains('comments')) {
          const objectStore = db.createObjectStore('comments', { 
            keyPath: 'id', 
            autoIncrement: true 
          });

          // インデックス作成
          objectStore.createIndex('grade', 'grade', { unique: false });
          objectStore.createIndex('type', 'comment_type', { unique: false });
          objectStore.createIndex('subject', 'subject', { unique: false });
          objectStore.createIndex('text', 'text', { unique: false });
        }
      };
    });
  }

  // データ追加
  async addComment(comment) {
    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction(['comments'], 'readwrite');
      const store = transaction.objectStore('comments');
      const request = store.add(comment);

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  // 複数データ追加
  async addComments(comments) {
    const transaction = this.db.transaction(['comments'], 'readwrite');
    const store = transaction.objectStore('comments');
    
    const promises = comments.map(comment => {
      return new Promise((resolve, reject) => {
        const request = store.add(comment);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    });

    return Promise.all(promises);
  }

  // 全データ取得
  async getAllComments() {
    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction(['comments'], 'readonly');
      const store = transaction.objectStore('comments');
      const request = store.getAll();

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  // 条件検索
  async searchComments(filters) {
    const allComments = await this.getAllComments();
    
    return allComments.filter(comment => {
      // 学年フィルタ
      if (filters.grade && comment.grade !== filters.grade) {
        return false;
      }

      // 種類フィルタ
      if (filters.type && comment.comment_type !== filters.type) {
        return false;
      }

      // 教科/項目フィルタ
      if (filters.category && comment.subject !== filters.category) {
        return false;
      }

      // キーワード検索
      if (filters.keyword && !comment.text.includes(filters.keyword)) {
        return false;
      }

      return true;
    });
  }

  // 統計情報取得
  async getStats() {
    const comments = await this.getAllComments();
    
    const stats = {
      total: comments.length,
      byGrade: {},
      byType: { '教科': 0, '生活所見': 0 },
      byCategory: {}
    };

    comments.forEach(comment => {
      // 学年別
      if (comment.grade) {
        stats.byGrade[comment.grade] = (stats.byGrade[comment.grade] || 0) + 1;
      }

      // 種類別
      const type = comment.comment_type || '教科';
      stats.byType[type] = (stats.byType[type] || 0) + 1;

      // 教科/項目別
      if (comment.subject) {
        stats.byCategory[comment.subject] = (stats.byCategory[comment.subject] || 0) + 1;
      }
    });

    return stats;
  }

  // データ全削除
  async clearAll() {
    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction(['comments'], 'readwrite');
      const store = transaction.objectStore('comments');
      const request = store.clear();

      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }

  // データエクスポート（JSON）
  async exportData() {
    const comments = await this.getAllComments();
    const dataStr = JSON.stringify(comments, null, 2);
    const blob = new Blob([dataStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    
    const link = document.createElement('a');
    link.href = url;
    link.download = `comments_backup_${new Date().toISOString().slice(0,10)}.json`;
    link.click();
    
    URL.revokeObjectURL(url);
  }

  // データインポート（JSON）
  async importData(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      
      reader.onload = async (e) => {
        try {
          const comments = JSON.parse(e.target.result);
          
          // 既存データをクリア
          await this.clearAll();
          
          // 新データを追加
          await this.addComments(comments);
          
          resolve(comments.length);
        } catch (error) {
          reject(error);
        }
      };
      
      reader.onerror = () => reject(reader.error);
      reader.readAsText(file);
    });
  }
}

// グローバルインスタンス
const commentDB = new CommentDB();