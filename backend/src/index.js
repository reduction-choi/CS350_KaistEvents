import express from 'express';
import cors from 'cors';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const app = express();
const PORT = process.env.PORT ?? 4000;
const PYTHON = process.env.PYTHON ?? 'python';
const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));

app.use(cors());
app.use(express.json());

/** connection.py 의 connect_KAIST() 를 파이썬 프로세스로 실행 */
function runConnectKAIST() {
  return new Promise((resolve, reject) => {
    execFile(
      PYTHON,
      ['-c', 'import connection; connection.connect_KAIST()'],
      // Windows 에서 파이썬 출력(한글)이 cp949 로 나와 에러 메시지가 깨지는 것 방지
      { cwd: SRC_DIR, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } },
      (err, stdout, stderr) => {
        if (stdout) console.log(stdout);
        if (err) return reject(new Error(stderr || err.message));
        resolve(stdout);
      },
    );
  });
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.post('/api/admin/connect-portal', async (_req, res) => {
  try {
    await runConnectKAIST();
    res.json({ message: '포탈 연동 요청을 처리했습니다.' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: '포탈 연동 중 오류가 발생했습니다.' });
  }
});

app.listen(PORT, () => {
  console.log(`Backend listening on http://localhost:${PORT}`);
});
