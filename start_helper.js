/**
 * 启动辅助脚本 - 获取本机局域网 IP
 * 避免批处理 findstr 在中文 Windows 上的编码问题
 */
const { execSync } = require('child_process');

let ip = '127.0.0.1';
try {
  const out = execSync('ipconfig', { encoding: 'utf8', timeout: 5000 });
  // 匹配 192.168.x.x, 10.x.x.x, 172.16-31.x.x
  const m = out.match(/(?:192\.168\.\d+\.\d+)|(?:10\.\d+\.\d+\.\d+)|(?:172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)/);
  if (m) ip = m[0];
} catch (e) {
  // 静默失败，默认 127.0.0.1
}

console.log(ip);
