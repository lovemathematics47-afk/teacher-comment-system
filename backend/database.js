const sqlite3 = require('sqlite3').verbose();
const path = require('path');

const dbPath = path.join(__dirname, 'comments.db');
let db;

// データベース初期化
function initDatabase() {
  db = new sqlite3.Database(dbPath, (err) => {
    if (err) {
      console.error('データベース接続エラー:', err);
    } else {
      console.log('✅ データベースに接続しました');
      createTables();
    }
  });
}

// テーブル作成
function createTables() {
  const createTableSQL = `
    CREATE TABLE IF NOT EXISTS comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subject TEXT NOT NULL,
      aspect TEXT NOT NULL,
      text TEXT NOT NULL,
      grade TEXT,
      semester TEXT,
      keywords TEXT,
      student_name TEXT,
      evaluation TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(subject, aspect, text, grade)
    )
  `;

  db.run(createTableSQL, (err) => {
    if (err) {
      console.error('テーブル作成エラー:', err);
    } else {
      console.log('✅ テーブルを作成/確認しました');
    }
  });
}

// コメント保存
function saveComment(comment) {
  return new Promise((resolve, reject) => {
    const sql = `
      INSERT INTO comments (subject, aspect, text, grade, semester, keywords, student_name, evaluation)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `;

    const params = [
      comment.subject,
      comment.aspect,
      comment.text,
      comment.grade,
      comment.semester,
      comment.keywords,
      comment.studentName,
      comment.evaluation
    ];

    db.run(sql, params, function(err) {
      if (err) {
        if (err.message.includes('UNIQUE constraint failed')) {
          resolve({ duplicate: true });
        } else {
          reject(err);
        }
      } else {
        resolve({ id: this.lastID, duplicate: false });
      }
    });
  });
}

// コメント検索（学年フィルタ対応）
function searchComments(filters) {
  return new Promise((resolve, reject) => {
    let sql = 'SELECT * FROM comments WHERE 1=1';
    const params = [];

    // 教科フィルタ
    if (filters.subject) {
      sql += ' AND subject = ?';
      params.push(filters.subject);
    }

    // 観点フィルタ
    if (filters.aspect) {
      sql += ' AND aspect = ?';
      params.push(filters.aspect);
    }

    // 学年フィルタ（重要：複数の形式に対応）
    if (filters.grade) {
      // gradeが数字のみの場合、複数パターンでマッチング
      // 例: "1" → "1", "1年", "小1" などにマッチ
      sql += ' AND (grade = ? OR grade = ? || "年" OR grade LIKE ? || "%")';
      params.push(filters.grade);
      params.push(filters.grade);
      params.push(filters.grade);
    }

    // キーワードフィルタ
    if (filters.keywords) {
      const keywordList = filters.keywords.trim().split(/\s+/);
      keywordList.forEach(keyword => {
        sql += ' AND (text LIKE ? OR keywords LIKE ?)';
        params.push(`%${keyword}%`);
        params.push(`%${keyword}%`);
      });
    }

    sql += ' ORDER BY created_at DESC LIMIT 100';

    console.log('🔍 SQL:', sql);
    console.log('📊 Params:', params);

    db.all(sql, params, (err, rows) => {
      if (err) {
        console.error('検索エラー:', err);
        reject(err);
      } else {
        console.log(`✅ 検索結果: ${rows.length}件`);
        resolve(rows);
      }
    });
  });
}

// 統計情報取得
function getStatistics() {
  return new Promise((resolve, reject) => {
    const queries = {
      totalComments: 'SELECT COUNT(*) as count FROM comments',
      totalSubjects: 'SELECT COUNT(DISTINCT subject) as count FROM comments',
      totalAspects: 'SELECT COUNT(DISTINCT aspect) as count FROM comments',
      lastUpdated: 'SELECT MAX(created_at) as date FROM comments'
    };

    const stats = {};
    let completed = 0;
    const total = Object.keys(queries).length;

    Object.entries(queries).forEach(([key, query]) => {
      db.get(query, (err, row) => {
        if (err) {
          console.error(`統計情報取得エラー (${key}):`, err);
          stats[key] = 0;
        } else {
          if (key === 'lastUpdated') {
            stats[key] = row.date;
          } else {
            stats[key] = row.count;
          }
        }

        completed++;
        if (completed === total) {
          resolve(stats);
        }
      });
    });
  });
}

// 全コメント取得
function getAllComments() {
  return new Promise((resolve, reject) => {
    db.all('SELECT * FROM comments ORDER BY created_at DESC', (err, rows) => {
      if (err) {
        reject(err);
      } else {
        resolve(rows);
      }
    });
  });
}

// コメント削除
function deleteComment(id) {
  return new Promise((resolve, reject) => {
    db.run('DELETE FROM comments WHERE id = ?', [id], function(err) {
      if (err) {
        reject(err);
      } else {
        resolve(this.changes > 0);
      }
    });
  });
}

// データベースのクリーンアップ（開発用）
function clearAllComments() {
  return new Promise((resolve, reject) => {
    db.run('DELETE FROM comments', (err) => {
      if (err) {
        reject(err);
      } else {
        resolve();
      }
    });
  });
}

// データベース内のすべての学年データを表示（デバッグ用）
function debugGradeData() {
  return new Promise((resolve, reject) => {
    db.all('SELECT DISTINCT grade FROM comments WHERE grade IS NOT NULL', (err, rows) => {
      if (err) {
        reject(err);
      } else {
        console.log('📚 データベース内の学年データ:', rows);
        resolve(rows);
      }
    });
  });
}

module.exports = {
  initDatabase,
  saveComment,
  searchComments,
  getStatistics,
  getAllComments,
  deleteComment,
  clearAllComments,
  debugGradeData
};