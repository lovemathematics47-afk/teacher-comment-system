const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const multer = require('multer');
const XLSX = require('xlsx');
const path = require('path');
const cors = require('cors');
const fs = require('fs');

const app = express();
const PORT = 3000;

// ミドルウェア設定
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '../frontend')));

// データベース接続
const db = new sqlite3.Database('./comments.db', (err) => {
  if (err) {
    console.error('データベース接続エラー:', err);
  } else {
    console.log('データベースに接続しました');
    initDatabase();
  }
});

// データベース初期化
function initDatabase() {
  // comment_typeカラムが存在しない場合は追加
  db.run(`
    ALTER TABLE comments ADD COLUMN comment_type TEXT DEFAULT '教科'
  `, (err) => {
    if (err && !err.message.includes('duplicate column name')) {
      console.error('カラム追加エラー:', err);
    } else if (!err) {
      console.log('comment_typeカラムを追加しました');
    }
  });
}

// ファイルアップロード設定
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 } // 10MB
});

// 学年別教科マッピング
const SUBJECTS_BY_GRADE = {
  '1': ['国語', '算数', '生活', '音楽', '図画工作', '体育'],
  '2': ['国語', '算数', '生活', '音楽', '図画工作', '体育'],
  '3': ['国語', '算数', '理科', '社会', '音楽', '図画工作', '体育', '外国語活動'],
  '4': ['国語', '算数', '理科', '社会', '音楽', '図画工作', '体育', '外国語活動'],
  '5': ['国語', '算数', '理科', '社会', '音楽', '図画工作', '体育', '家庭', '外国語'],
  '6': ['国語', '算数', '理科', '社会', '音楽', '図画工作', '体育', '家庭', '外国語']
};

// 生活所見10項目
const LIFE_ITEMS = [
  '基本的な生活習慣',
  '健康・体力の向上',
  '自主・自律',
  '責任感',
  '創意工夫',
  '思いやり・協力',
  '生命尊重・自然愛護',
  '勤労・奉仕',
  '公正・公平',
  '公共心・公徳心'
];

// ルート
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '../frontend/index.html'));
});

app.get('/knowledge', (req, res) => {
  res.sendFile(path.join(__dirname, '../frontend/knowledge.html'));
});

// 学年別教科取得API
app.get('/api/subjects/:grade', (req, res) => {
  const grade = req.params.grade;
  const subjects = SUBJECTS_BY_GRADE[grade] || [];
  res.json({ subjects });
});

// 生活所見項目取得API
app.get('/api/life-items', (req, res) => {
  res.json({ items: LIFE_ITEMS });
});

// 統計情報取得API
app.get('/api/stats', (req, res) => {
  const stats = {
    total: 0,
    byGrade: {},
    byType: { '教科': 0, '生活所見': 0 },
    byCategory: {}
  };

  // 総数取得
  db.get('SELECT COUNT(*) as count FROM comments', (err, row) => {
    if (err) {
      return res.status(500).json({ error: err.message });
    }
    stats.total = row.count;

    // 学年別集計
    db.all(`
      SELECT grade, COUNT(*) as count 
      FROM comments 
      WHERE grade IS NOT NULL AND grade != ''
      GROUP BY grade 
      ORDER BY grade
    `, (err, rows) => {
      if (err) {
        return res.status(500).json({ error: err.message });
      }
      rows.forEach(row => {
        stats.byGrade[row.grade] = row.count;
      });

      // 種類別集計
      db.all(`
        SELECT comment_type, COUNT(*) as count 
        FROM comments 
        GROUP BY comment_type
      `, (err, rows) => {
        if (err) {
          return res.status(500).json({ error: err.message });
        }
        rows.forEach(row => {
          const type = row.comment_type || '教科';
          stats.byType[type] = row.count;
        });

        // 教科/項目別集計
        db.all(`
          SELECT subject, COUNT(*) as count 
          FROM comments 
          WHERE subject IS NOT NULL AND subject != ''
          GROUP BY subject 
          ORDER BY count DESC
        `, (err, rows) => {
          if (err) {
            return res.status(500).json({ error: err.message });
          }
          rows.forEach(row => {
            stats.byCategory[row.subject] = row.count;
          });

          res.json(stats);
        });
      });
    });
  });
});

// Excelファイルアップロード処理
app.post('/api/upload', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'ファイルが選択されていません' });
    }

    const { grade, type, category } = req.body;

    if (!grade || !type || !category) {
      return res.status(400).json({ error: '学年、種類、教科/項目を選択してください' });
    }

    // Excelファイル読み込み
    const workbook = XLSX.read(req.file.buffer, { type: 'buffer' });
    const sheetName = workbook.SheetNames[0];
    const worksheet = workbook.Sheets[sheetName];
    const data = XLSX.utils.sheet_to_json(worksheet, { header: 1 });

    if (data.length === 0) {
      return res.status(400).json({ error: 'ファイルにデータがありません' });
    }

    // データ解析と保存
    const results = await parseAndSaveData(data, grade, type, category);

    res.json({
      success: true,
      message: `${results.success}件のデータを登録しました`,
      details: results
    });

  } catch (error) {
    console.error('アップロードエラー:', error);
    res.status(500).json({ error: 'ファイル処理中にエラーが発生しました: ' + error.message });
  }
});

// データ解析・保存関数
function parseAndSaveData(data, grade, type, category) {
  return new Promise((resolve, reject) => {
    let success = 0;
    let skipped = 0;
    let errors = 0;

    // ヘッダー行を探す（最初の非空行）
    let headerRowIndex = 0;
    for (let i = 0; i < Math.min(5, data.length); i++) {
      if (data[i] && data[i].some(cell => cell)) {
        headerRowIndex = i;
        break;
      }
    }

    // データ行を処理
    const dataRows = data.slice(headerRowIndex + 1);
    let processed = 0;

    dataRows.forEach((row, index) => {
      // 空行をスキップ
      if (!row || row.every(cell => !cell || cell === '')) {
        skipped++;
        checkComplete();
        return;
      }

      // 評定とコメントを抽出（柔軟に対応）
      let evaluation = '';
      let comment = '';

      // 行の各セルをチェック
      for (let i = 0; i < row.length; i++) {
        const cell = String(row[i] || '').trim();
        if (!cell) continue;

        // 評定らしい文字列（短い、または特定のキーワード）
        if (cell.length <= 10 && !evaluation) {
          evaluation = cell;
        }
        // コメント（長い文章）
        else if (cell.length > 10 && !comment) {
          comment = cell;
        }
        // 両方見つかったら終了
        if (evaluation && comment) break;
      }

      // コメントが必須
      if (!comment) {
        skipped++;
        checkComplete();
        return;
      }

      // データベースに保存
      const sql = `
        INSERT INTO comments (subject, aspect, text, grade, evaluation, comment_type, created_at)
        VALUES (?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
      `;

      // aspectの値を設定（生活所見の場合は項目名、教科の場合は空またはデフォルト）
      const aspect = type === '生活所見' ? category : '';

      db.run(sql, [category, aspect, comment, grade + '年', evaluation, type], function(err) {
        if (err) {
          console.error('保存エラー:', err);
          errors++;
        } else {
          success++;
        }
        checkComplete();
      });
    });

    function checkComplete() {
      processed++;
      if (processed >= dataRows.length) {
        resolve({ success, skipped, errors });
      }
    }

    // データがない場合
    if (dataRows.length === 0) {
      resolve({ success: 0, skipped: 0, errors: 0 });
    }
  });
}

// コメント検索API
app.get('/api/comments', (req, res) => {
  const { grade, type, category, keyword } = req.query;
  
  let sql = 'SELECT * FROM comments WHERE 1=1';
  const params = [];

  if (grade) {
    sql += ' AND grade = ?';
    params.push(grade);
  }

  if (type) {
    sql += ' AND comment_type = ?';
    params.push(type);
  }

  if (category) {
    sql += ' AND subject = ?';
    params.push(category);
  }

  if (keyword) {
    sql += ' AND text LIKE ?';
    params.push(`%${keyword}%`);
  }

  sql += ' ORDER BY created_at DESC LIMIT 100';

  db.all(sql, params, (err, rows) => {
    if (err) {
      return res.status(500).json({ error: err.message });
    }
    res.json(rows);
  });
});

// サーバー起動
app.listen(PORT, () => {
  console.log(`=================================`);
  console.log(`サーバーが起動しました！`);
  console.log(`http://localhost:${PORT}`);
  console.log(`=================================`);
});