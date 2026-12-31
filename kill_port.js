/**
 * 释放被占用端口上的旧服务器进程
 * 用法: node kill_port.js [端口, 默认 8888]
 * - 找到并关闭「所有」监听该端口的 node.exe (游戏服务器)
 * - 等待端口真正释放后才算成功
 * - 非 node 程序占用则明确提示, 不乱杀
 */
const { execSync } = require('child_process');
const port = process.argv[2] || '8888';

function netstatLines() {
  try { return execSync('netstat -ano', { encoding: 'utf8', timeout: 8000 }).split(/\r?\n/); }
  catch (e) { return []; }
}

// 找出监听指定端口的全部 PID (IPv4 + IPv6)
function findPids(p) {
  const pids = [];
  const re = new RegExp(':' + p + '\\s');
  for (const line of netstatLines()) {
    if (re.test(line) && line.includes('LISTENING')) {
      const parts = line.trim().split(/\s+/);
      const pid = parts[parts.length - 1];
      if (/^\d+$/.test(pid) && !pids.includes(pid)) pids.push(pid);
    }
  }
  return pids;
}

function isNode(pid) {
  try {
    const out = execSync(`tasklist /FI "PID eq ${pid}" /FO CSV /NH`, { encoding: 'utf8', timeout: 5000 });
    return /node\.exe/i.test(out);
  } catch (e) { return false; }
}

function sleep(ms) { const t = Date.now(); while (Date.now() - t < ms) {} }

// ===== 1. 检查端口 =====
let pids = findPids(port);
if (pids.length === 0) {
  console.log(`[PORT] 端口 ${port} 空闲, 可直接使用`);
  process.exit(0);
}
console.log(`[PORT] 端口 ${port} 被 ${pids.length} 个进程占用: PID=${pids.join(', ')}`);

// ===== 2. 关闭所有 node 进程, 其余提示不杀 =====
let allHandled = true;
for (const pid of pids) {
  if (isNode(pid)) {
    console.log(`[PORT] 关闭旧游戏服务器 PID=${pid} ...`);
    try {
      execSync(`taskkill /PID ${pid} /F`, { timeout: 5000 });
      console.log(`[PORT] 已关闭 PID=${pid}`);
    } catch (e) {
      console.log(`[PORT] 关闭 PID=${pid} 失败: ${e.message}`);
      allHandled = false;
    }
  } else {
    console.log(`[PORT] PID=${pid} 不是游戏服务器(node), 不自动关闭`);
    console.log(`       如需手动关闭: taskkill /F /PID ${pid}`);
    allHandled = false;
  }
}

// ===== 3. 等待端口真正释放 (最多 5 秒) =====
let freed = false;
for (let i = 0; i < 10; i++) {
  if (findPids(port).length === 0) { freed = true; break; }
  sleep(500);
}

if (freed) {
  console.log(`[PORT] 端口 ${port} 已释放, 可以启动服务器`);
  process.exit(0);
} else if (allHandled) {
  console.log(`[PORT] 端口仍显示占用, 可能是系统短暂延迟, 请稍后重试`);
  process.exit(1);
} else {
  console.log(`[PORT] 端口被其他程序占用, 无法自动解决`);
  process.exit(1);
}
