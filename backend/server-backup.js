cat > server-fixed.js << 'EOF'
const express = require('express');
const multer = require('multer');
const xlsx = require('xlsx');
const cors = require('cors');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = 3000;

// ミドルウェアの設定
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// デバッグ用ミドルウェア
app.use((req, res, next) => {
    console.log(`${new Date().toISOString()} - ${req.method} ${req.url}`);
    next();
});

// アップロードディレクトリの作成
const uploadDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
}

// Multerの設定
const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        cb(null, uploadDir);
    },
    filename: function (req, file, cb) {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        const ext = path.extname(file.originalname);
        cb(null, uniqueSuffix + '-' + file.originalname);
    }
});

const upload = multer({ 
    storage: storage,
    limits: {
        fileSize: 10 * 1024 * 1024
    }
});

// ===== APIルートを最初に定義 =====

// ヘルスチェック
app.get('/api/health', (req, res) => {
    console.log('Health check endpoint hit');
    res.json({ 
        status: 'ok', 
        timestamp: new Date().toISOString(),
        message: 'Server is running'
    });
});

// ファイルアップロード
app.post('/api/upload', upload.single('file'), (req, res) => {
    console.log('Upload endpoint hit');
    
    if (!req.file) {
        return res.status(400).json({ 
            success: false, 
            message: 'ファイルがアップロードされていません' 
        });
    }

    const filePath = req.file.path;
    const fileExt = path.extname(req.file.originalname).toLowerCase();
    
    try {
        let processedData = {
            type: fileExt.substring(1),
            fileName: req.file.originalname,
            size: req.file.size
        };

        if (fileExt === '.xlsx' || fileExt === '.xls') {
            const workbook = xlsx.readFile(filePath);
            const sheetNames = workbook.SheetNames;
            const firstSheet = xlsx.utils.sheet_to_json(workbook.Sheets[sheetNames[0]]);
            
            processedData.sheets = sheetNames;
            processedData.rowCount = firstSheet.length;
        } else if (fileExt === '.csv') {
            const workbook = xlsx.readFile(filePath);
            const data = xlsx.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]]);
            processedData.rowCount = data.length;
        }

        // ファイルを削除
        fs.unlinkSync(filePath);

        res.json({
            success: true,
            message: 'ファイルが正常にアップロードされました',
            file: processedData
        });

    } catch (error) {
        console.error('Processing error:', error);
        if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
        }
        res.status(500).json({
            success: false,
            message: 'ファイル処理中にエラーが発生しました'
        });
    }
});

// ===== 静的ファイルは最後に =====
app.use(express.static(path.join(__dirname, '../frontend')));

// ルートパス
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, '../frontend/index.html'));
});

// 404ハンドリング（最後に配置）
app.use((req, res) => {
    console.log('404:', req.url);
    res.status(404).json({ 
        error: 'ページが見つかりません', 
        path: req.url 
    });
});

// サーバー起動
app.listen(PORT, () => {
    console.log('========================================');
    console.log('教員向け通知表コメント管理システム');
    console.log('========================================');
    console.log(`サーバー起動: http://localhost:${PORT}`);
    console.log(`ナレッジベース: http://localhost:${PORT}/knowledge.html`);
    console.log('');
    console.log('エンドポイント:');
    console.log(`- GET  http://localhost:${PORT}/api/health`);
    console.log(`- POST http://localhost:${PORT}/api/upload`);
    console.log('========================================');
});
EOF