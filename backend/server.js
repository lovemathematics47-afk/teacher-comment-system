const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const multer = require('multer');
const XLSX = require('xlsx');
const path = require('path');
const cors = require('cors');
const fs = require('fs');
const archiver = require('archiver');

const app = express();
const PORT = 3000;

// ミドルウェア設定
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '../frontend')));

// バックアップフォルダの作成
const backupDir = path.join(__dirname, 'backups');
if (!fs.existsSync(backupDir)) {
  fs.mkdirSync(backupDir);
}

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
  db.run(`
    CREATE TABLE IF NOT EXISTS comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subject TEXT,
      aspect TEXT,
      text TEXT NOT NULL,
      grade TEXT,
      evaluation TEXT,
      comment_type TEXT DEFAULT '教科',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `, (err) => {
    if (err) {
      console.error('テーブル作成エラー:', err);
    }
  });

  db.run(`
    ALTER TABLE comments ADD COLUMN comment_type TEXT DEFAULT '教科'
  `, (err) => {
    if (err && !err.message.includes('duplicate column name')) {
      console.error('カラム追加エラー:', err);
    }
  });
}

// 学年正規化関数
function normalizeGrade(grade) {
  if (!grade) return grade;
  
  const gradeStr = String(grade).trim();
  
  if (gradeStr.endsWith('年')) {
    return gradeStr;
  }
  
  if (/^\d+$/.test(gradeStr)) {
    return gradeStr + '年';
  }
  
  return gradeStr + '年';
}

// ファイルアップロード設定
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }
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

// ========== ルート ==========
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '../frontend/index.html'));
});

app.get('/knowledge', (req, res) => {
  res.sendFile(path.join(__dirname, '../frontend/knowledge.html'));
});

app.get('/generation', (req, res) => {
  res.sendFile(path.join(__dirname, '../frontend/generation.html'));
});

app.get('/management', (req, res) => {
  res.sendFile(path.join(__dirname, '../frontend/management.html'));
});

// ========== 基本API ==========
app.get('/api/subjects/:grade', (req, res) => {
  const grade = req.params.grade;
  const subjects = SUBJECTS_BY_GRADE[grade] || [];
  res.json({ subjects });
});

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

  db.get('SELECT COUNT(*) as count FROM comments', (err, row) => {
    if (err) {
      return res.status(500).json({ error: err.message });
    }
    stats.total = row.count;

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

// ========== アップロード機能 ==========
app.post('/api/upload', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'ファイルが選択されていません' });
    }

    const { grade, type, category } = req.body;

    if (!grade || !type || !category) {
      return res.status(400).json({ error: '学年、種類、教科/項目を選択してください' });
    }

    const workbook = XLSX.read(req.file.buffer, { type: 'buffer' });
    const sheetName = workbook.SheetNames[0];
    const worksheet = workbook.Sheets[sheetName];
    const data = XLSX.utils.sheet_to_json(worksheet, { header: 1 });

    if (data.length === 0) {
      return res.status(400).json({ error: 'ファイルにデータがありません' });
    }

    const results = await parseAndSaveData(data, grade, type, category);

    res.json({
      success: true,
      message: `${results.success}件のデータを登録しました（重複スキップ: ${results.duplicates}件）`,
      details: results
    });

  } catch (error) {
    console.error('アップロードエラー:', error);
    res.status(500).json({ error: 'ファイル処理中にエラーが発生しました: ' + error.message });
  }
});

function parseAndSaveData(data, grade, type, category) {
  return new Promise((resolve, reject) => {
    let success = 0;
    let skipped = 0;
    let duplicates = 0;
    let errors = 0;

    let headerRowIndex = 0;
    for (let i = 0; i < Math.min(5, data.length); i++) {
      if (data[i] && data[i].some(cell => cell)) {
        headerRowIndex = i;
        break;
      }
    }

    const dataRows = data.slice(headerRowIndex + 1);
    let processed = 0;

    dataRows.forEach((row, index) => {
      if (!row || row.every(cell => !cell || cell === '')) {
        skipped++;
        checkComplete();
        return;
      }

      let evaluation = '';
      let comment = '';

      for (let i = 0; i < row.length; i++) {
        const cell = String(row[i] || '').trim();
        if (!cell) continue;

        if (cell.length <= 10 && !evaluation) {
          evaluation = cell;
        } else if (cell.length > 10 && !comment) {
          comment = cell;
        }
        if (evaluation && comment) break;
      }

      if (!comment) {
        skipped++;
        checkComplete();
        return;
      }

      const aspect = type === '生活所見' ? category : '';
      const gradeWithSuffix = normalizeGrade(grade);

      const checkSql = `
        SELECT COUNT(*) as count 
        FROM comments 
        WHERE grade = ? 
          AND comment_type = ? 
          AND subject = ? 
          AND text = ?
      `;

      db.get(checkSql, [gradeWithSuffix, type, category, comment], (err, row) => {
        if (err) {
          console.error('重複チェックエラー:', err);
          errors++;
          checkComplete();
          return;
        }

        if (row.count > 0) {
          duplicates++;
          checkComplete();
          return;
        }

        const insertSql = `
          INSERT INTO comments (subject, aspect, text, grade, evaluation, comment_type, created_at)
          VALUES (?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
        `;

        db.run(insertSql, [category, aspect, comment, gradeWithSuffix, evaluation, type], function(err) {
          if (err) {
            console.error('保存エラー:', err);
            errors++;
          } else {
            success++;
          }
          checkComplete();
        });
      });
    });

    function checkComplete() {
      processed++;
      if (processed >= dataRows.length) {
        resolve({ success, skipped, duplicates, errors });
      }
    }

    if (dataRows.length === 0) {
      resolve({ success: 0, skipped: 0, duplicates: 0, errors: 0 });
    }
  });
}

// ========== コメント検索・管理API ==========
app.get('/api/comments', (req, res) => {
  let { grade, type, category, keyword, page = 1, limit = 50 } = req.query;
  
  if (grade) {
    grade = normalizeGrade(grade);
  }
  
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

  const countSql = sql.replace('SELECT *', 'SELECT COUNT(*) as count');
  db.get(countSql, params, (err, countRow) => {
    if (err) {
      return res.status(500).json({ error: err.message });
    }

    const totalCount = countRow.count;
    const offset = (page - 1) * limit;

    sql += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
    params.push(parseInt(limit), offset);

    db.all(sql, params, (err, rows) => {
      if (err) {
        return res.status(500).json({ error: err.message });
      }
      res.json({
        data: rows,
        total: totalCount,
        page: parseInt(page),
        limit: parseInt(limit),
        totalPages: Math.ceil(totalCount / limit)
      });
    });
  });
});

// 個別データ取得
app.get('/api/comments/:id', (req, res) => {
  const { id } = req.params;
  db.get('SELECT * FROM comments WHERE id = ?', [id], (err, row) => {
    if (err) {
      return res.status(500).json({ error: err.message });
    }
    if (!row) {
      return res.status(404).json({ error: 'データが見つかりません' });
    }
    res.json(row);
  });
});

// データ更新
app.put('/api/comments/:id', (req, res) => {
  const { id } = req.params;
  let { subject, aspect, text, grade, evaluation, comment_type } = req.body;

  grade = normalizeGrade(grade);

  const sql = `
    UPDATE comments 
    SET subject = ?, aspect = ?, text = ?, grade = ?, evaluation = ?, comment_type = ?
    WHERE id = ?
  `;

  db.run(sql, [subject, aspect, text, grade, evaluation, comment_type, id], function(err) {
    if (err) {
      return res.status(500).json({ error: err.message });
    }
    if (this.changes === 0) {
      return res.status(404).json({ error: 'データが見つかりません' });
    }
    res.json({ success: true, message: 'データを更新しました' });
  });
});

// 個別削除
app.delete('/api/comments/:id', (req, res) => {
  const { id } = req.params;
  db.run('DELETE FROM comments WHERE id = ?', [id], function(err) {
    if (err) {
      return res.status(500).json({ error: err.message });
    }
    if (this.changes === 0) {
      return res.status(404).json({ error: 'データが見つかりません' });
    }
    res.json({ success: true, message: 'データを削除しました' });
  });
});

// 一括削除
app.post('/api/comments/bulk-delete', (req, res) => {
  const { ids } = req.body;
  if (!ids || !Array.isArray(ids) || ids.length === 0) {
    return res.status(400).json({ error: '削除するIDを指定してください' });
  }

  const placeholders = ids.map(() => '?').join(',');
  const sql = `DELETE FROM comments WHERE id IN (${placeholders})`;

  db.run(sql, ids, function(err) {
    if (err) {
      return res.status(500).json({ error: err.message });
    }
    res.json({ success: true, message: `${this.changes}件のデータを削除しました` });
  });
});

// 全データ削除
app.post('/api/comments/delete-all', (req, res) => {
  const { confirm } = req.body;
  
  if (confirm !== 'DELETE_ALL') {
    return res.status(400).json({ error: '確認コードが一致しません' });
  }

  db.run('DELETE FROM comments', function(err) {
    if (err) {
      return res.status(500).json({ error: err.message });
    }
    
    const deletedCount = this.changes;
    
    // IDをリセット
    db.run('DELETE FROM sqlite_sequence WHERE name="comments"', (err) => {
      res.json({ 
        success: true, 
        message: `全${deletedCount}件のデータを削除しました` 
      });
    });
  });
});

// ========== コメント自動生成API ==========
app.post('/api/generate-comment', (req, res) => {
  const { grade, type, category } = req.body;

  if (!grade || !type || !category) {
    return res.status(400).json({ error: '学年、種類、教科/項目を選択してください' });
  }

  const normalizedGrade = normalizeGrade(grade);

  const sql = `
    SELECT text FROM comments 
    WHERE grade = ? 
      AND comment_type = ? 
      AND subject = ?
    ORDER BY RANDOM()
    LIMIT 30
  `;

  db.all(sql, [normalizedGrade, type, category], (err, rows) => {
    if (err) {
      return res.status(500).json({ error: err.message });
    }

    if (rows.length === 0) {
      return res.json({ 
        success: false, 
        message: '該当するデータがありません。先にデータを登録してください。',
        generated: []
      });
    }

    const generatedComments = generateNewComments(rows.map(r => r.text));

    res.json({
      success: true,
      generated: generatedComments,
      sourceCount: rows.length
    });
  });
});

// コメント生成関数
function generateNewComments(existingComments) {
  const introductions = [];
  const actions = [];
  const conclusions = [];

  existingComments.forEach(comment => {
    const sentences = comment.split(/。/).filter(s => s.trim().length > 0);
    
    sentences.forEach(sentence => {
      const trimmed = sentence.trim();
      if (trimmed.length < 5) return;

      if (/(の学習|について|では|において|の実験|の観察|の活動)/.test(trimmed) && 
          trimmed.length < 30) {
        introductions.push(trimmed);
      }
      else if (/(取り組み|理解し|観察し|考察し|工夫し|協力し|努力し)/.test(trimmed)) {
        actions.push(trimmed);
      }
      else if (/(ました|ています|できました|見られました|育っています)$/.test(trimmed)) {
        conclusions.push(trimmed);
      }
    });
  });

  if (introductions.length < 2 || actions.length < 2 || conclusions.length < 2) {
    return existingComments.slice(0, 5);
  }

  const generated = new Set();
  let attempts = 0;
  const maxAttempts = 30;

  const existingSet = new Set(existingComments.map(c => c.replace(/\s+/g, '')));

  while (generated.size < 5 && attempts < maxAttempts) {
    attempts++;
    
    let newComment = '';
    
    if (Math.random() > 0.3 && introductions.length > 0 && actions.length > 0 && conclusions.length > 0) {
      const intro = introductions[Math.floor(Math.random() * introductions.length)];
      const action = actions[Math.floor(Math.random() * actions.length)];
      const conclusion = conclusions[Math.floor(Math.random() * conclusions.length)];
      newComment = `${intro}、${action}、${conclusion}。`;
    }
    else if (actions.length > 0 && conclusions.length > 0) {
      const action = actions[Math.floor(Math.random() * actions.length)];
      const conclusion = conclusions[Math.floor(Math.random() * conclusions.length)];
      newComment = `${action}、${conclusion}。`;
    }

    if (newComment) {
      const normalized = newComment.replace(/\s+/g, '');
      
      if (existingSet.has(normalized)) {
        continue;
      }

      let isTooSimilar = false;
      for (const existing of existingComments) {
        const existingNorm = existing.replace(/\s+/g, '');
        
        if (normalized.length > 50 && existingNorm.includes(normalized.slice(0, 50))) {
          isTooSimilar = true;
          break;
        }
        if (existingNorm.length > 50 && normalized.includes(existingNorm.slice(0, 50))) {
          isTooSimilar = true;
          break;
        }
      }

      if (!isTooSimilar) {
        generated.add(newComment);
      }
    }
  }

  if (generated.size === 0) {
    const shuffled = [...existingComments].sort(() => Math.random() - 0.5);
    return shuffled.slice(0, 5);
  }

  return Array.from(generated);
}

// ========== エクスポート機能 ==========
app.get('/api/export', (req, res) => {
  db.all('SELECT * FROM comments ORDER BY grade, subject, created_at', (err, rows) => {
    if (err) {
      return res.status(500).json({ error: err.message });
    }

    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'コメントデータ');

    const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });

    res.setHeader('Content-Disposition', 'attachment; filename=comments_export.xlsx');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.send(buffer);
  });
});

// ========== バックアップ機能 ==========
app.post('/api/backup', (req, res) => {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, -5);
  const backupFile = path.join(backupDir, `backup_${timestamp}.db`);

  const readStream = fs.createReadStream('./comments.db');
  const writeStream = fs.createWriteStream(backupFile);

  readStream.pipe(writeStream);

  writeStream.on('finish', () => {
    res.json({ 
      success: true, 
      message: 'バックアップを作成しました',
      filename: `backup_${timestamp}.db`
    });
  });

  writeStream.on('error', (err) => {
    res.status(500).json({ error: 'バックアップの作成に失敗しました: ' + err.message });
  });
});

app.get('/api/backups', (req, res) => {
  fs.readdir(backupDir, (err, files) => {
    if (err) {
      return res.status(500).json({ error: err.message });
    }

    const backups = files
      .filter(file => file.startsWith('backup_') && file.endsWith('.db'))
      .map(file => {
        const stats = fs.statSync(path.join(backupDir, file));
        return {
          filename: file,
          size: stats.size,
          created: stats.mtime
        };
      })
      .sort((a, b) => b.created - a.created);

    res.json(backups);
  });
});

app.post('/api/restore', (req, res) => {
  const { filename } = req.body;
  if (!filename) {
    return res.status(400).json({ error: 'ファイル名を指定してください' });
  }

  const backupFile = path.join(backupDir, filename);
  if (!fs.existsSync(backupFile)) {
    return res.status(404).json({ error: 'バックアップファイルが見つかりません' });
  }

  db.close((err) => {
    if (err) {
      return res.status(500).json({ error: 'データベースのクローズに失敗しました' });
    }

    const readStream = fs.createReadStream(backupFile);
    const writeStream = fs.createWriteStream('./comments.db');

    readStream.pipe(writeStream);

    writeStream.on('finish', () => {
      global.db = new sqlite3.Database('./comments.db');
      res.json({ success: true, message: 'バックアップから復元しました' });
    });

    writeStream.on('error', (err) => {
      res.status(500).json({ error: '復元に失敗しました: ' + err.message });
    });
  });
});

app.delete('/api/backups/:filename', (req, res) => {
  const { filename } = req.params;
  const backupFile = path.join(backupDir, filename);

  if (!fs.existsSync(backupFile)) {
    return res.status(404).json({ error: 'ファイルが見つかりません' });
  }

  fs.unlink(backupFile, (err) => {
    if (err) {
      return res.status(500).json({ error: err.message });
    }
    res.json({ success: true, message: 'バックアップを削除しました' });
  });
});

// サーバー起動
app.listen(PORT, () => {
  console.log(`=================================`);
  console.log(`サーバーが起動しました！`);
  console.log(`http://localhost:${PORT}`);
  console.log(`=================================`);
});