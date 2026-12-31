/**
 * 联机功能自动化测试脚本
 * 验证: 连接 → 创建房间 → 生成房间号 → 加入房间 → 开局
 * 用法: node test_server.js
 */
const { WebSocket } = require('ws');

const PORT = 8899;
const BASE = `ws://127.0.0.1:${PORT}`;

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? '✅ PASS' : '❌ FAIL'}  ${name}${detail ? '  → ' + detail : ''}`);
}

// ========== 第一步: 启动服务器 ==========
console.log('\n[1] 启动测试服务器...');
const { spawn } = require('child_process');
const server = spawn('node', ['server.js', String(PORT)], {
  cwd: __dirname,
  stdio: ['ignore', 'pipe', 'pipe'],
});

let serverReady = false;
server.stdout.on('data', (d) => {
  const txt = d.toString();
  process.stdout.write('[server] ' + txt);
  if (txt.includes('已启动')) serverReady = true;
});
server.stderr.on('data', (d) => process.stderr.write('[server-err] ' + d.toString()));

// 等待服务器启动
function waitReady(tries = 30) {
  return new Promise((resolve) => {
    const t = setInterval(() => {
      if (serverReady) { clearInterval(t); resolve(true); }
      else if (--tries <= 0) { clearInterval(t); resolve(false); }
    }, 200);
  });
}

function connect(timeout = 3000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(BASE);
    const timer = setTimeout(() => reject(new Error('连接超时')), timeout);
    ws.on('open', () => { clearTimeout(timer); resolve(ws); });
    ws.on('error', (e) => { clearTimeout(timer); reject(e); });
  });
}

function waitMsg(ws, type, timeout = 3000, predicate = null) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`等待 ${type} 超时`)), timeout);
    ws.on('message', function onMsg(raw) {
      const msg = JSON.parse(raw.toString());
      if (msg.type === type && (!predicate || predicate(msg.payload))) {
        clearTimeout(timer);
        ws.removeListener('message', onMsg);
        resolve(msg);
      }
    });
  });
}

function send(ws, obj) { ws.send(JSON.stringify(obj)); }

(async () => {
  // ========== 第二步: 等待服务器就绪 ==========
  const ready = await waitReady();
  if (!ready) {
    console.log('❌ 服务器启动失败（可能 ws 依赖未装或端口冲突）');
    server.kill();
    process.exit(1);
  }
  console.log('[2] 服务器已就绪');

  // ========== 第三步: 测试创建房间 ==========
  console.log('\n[2] 测试「创建房间」...');
  let wsA;
  try {
    wsA = await connect();
    check('客户端A 连接服务器', true);

    const roomPromise = waitMsg(wsA, 'room_created');
    send(wsA, { type: 'create' });
    const roomResp = await roomPromise;
    check('收到 room_created 响应', true);
    check('生成 4 位房间号', /^[A-Z0-9]{4}$/.test(roomResp.payload.code), `房间号=${roomResp.payload.code}`);
    check('主机颜色为黑(1)', roomResp.payload.color === 1, `color=${roomResp.payload.color}`);

    // ========== 第四步: 测试加入房间 ==========
    console.log('\n[3] 测试「加入房间」...');
    const wsB = await connect();
    check('客户端B 连接服务器', true);

    const joinPromise = waitMsg(wsB, 'joined');
    send(wsB, { type: 'join', payload: { code: roomResp.payload.code } });
    const joinResp = await joinPromise;
    check('收到 joined 响应', true);
    check('加入者颜色为白(2)', joinResp.payload.color === 2, `color=${joinResp.payload.color}`);

    const readyPromise = waitMsg(wsA, 'opponent_ready');
    await readyPromise;
    check('主机收到 opponent_ready', true);

    // ========== 第五步: 测试落子对局 ==========
    console.log('\n[4] 测试「落子同步」...');
    const movePromise = waitMsg(wsB, 'move');
    send(wsA, { type: 'move', payload: { r: 7, c: 7 } });
    const moveResp = await movePromise;
    check('对手收到落子广播', moveResp.payload.r === 7 && moveResp.payload.c === 7 && moveResp.payload.color === 1,
      `r=${moveResp.payload.r},c=${moveResp.payload.c},color=${moveResp.payload.color}`);

    // 检查黑棋连五获胜 (必须黑白交替落子)
    // 注意: [4] 落子测试后轮到白棋走(turn=2), 所以从白棋开始
    console.log('\n[5] 测试「五连判定」...');
    const winPromise = waitMsg(wsB, 'move', 3000, (p) => p.winner !== undefined);
    const seq = [
      ['W',5,5], ['B',7,8],
      ['W',5,6], ['B',7,9],
      ['W',5,7], ['B',7,10],
      ['W',5,8], ['B',7,11], // 黑棋第5子: 连成五子获胜
    ];
    for (const [who, r, c] of seq) {
      send(who === 'B' ? wsA : wsB, { type: 'move', payload: { r, c } });
      await new Promise((r2) => setTimeout(r2, 60)); // 避免消息乱序
    }
    const winResp = await winPromise;
    check('交替落子全部被接受(能收到终局广播)', true);
    check('五连后返回赢家(黑=1)', winResp.payload.winner === 1, `winner=${winResp.payload.winner}`);
    check('返回连成五子的坐标', Array.isArray(winResp.payload.winCells) && winResp.payload.winCells.length >= 5,
      `winCells=${JSON.stringify(winResp.payload.winCells)}`);

    // 测试「新局同步」: 棋局结束后发 reset, 双方都收到, 且能继续落子
    console.log('\n[6] 测试「新局同步」...');
    const resetPromiseB = waitMsg(wsB, 'reset');
    send(wsA, { type: 'reset' });
    const resetResp = await resetPromiseB;
    check('对手收到 reset 广播', resetResp.type === 'reset', `type=${resetResp.type}`);

    const moveAfterReset = waitMsg(wsB, 'move');
    send(wsA, { type: 'move', payload: { r: 3, c: 3 } });
    const m2 = await moveAfterReset;
    check('重置后黑棋可继续落子', m2.payload.r === 3 && m2.payload.c === 3 && m2.payload.color === 1,
      `r=${m2.payload.r},c=${m2.payload.c},color=${m2.payload.color}`);

    // 测试「比分重置同步」
    console.log('\n[6.5] 测试「比分重置同步」...');
    const rsP = waitMsg(wsB, 'reset_scores');
    send(wsA, { type: 'reset_scores' });
    const rsResp = await rsP;
    check('对方收到 reset_scores', rsResp.type === 'reset_scores', `type=${rsResp.type}`);

    // 测试「断线关房」: 玩家离开 -> 对手收到通知, 旧房间号失效
    console.log('\n[7] 测试「断线关房」...');
    const wsA2 = await connect();
    const room2P = waitMsg(wsA2, 'room_created');
    send(wsA2, { type: 'create' });
    const room2 = await room2P;
    const wsB2 = await connect();
    const join2P = waitMsg(wsB2, 'joined');
    send(wsB2, { type: 'join', payload: { code: room2.payload.code } });
    await join2P;

    // 已在房间时重复创建应被拒绝
    const dupErrP = waitMsg(wsA2, 'error', 2000);
    send(wsA2, { type: 'create' });
    const dupErr = await dupErrP;
    check('重复创建房间被拒绝', dupErr.type === 'error', `payload=${dupErr.payload}`);

    const leftP = waitMsg(wsB2, 'opponent_left');
    wsA2.close(); // 主机离开
    const leftResp = await leftP;
    check('对手收到 opponent_left', leftResp.type === 'opponent_left', `type=${leftResp.type}`);

    const wsC = await connect();
    const errP = waitMsg(wsC, 'error');
    send(wsC, { type: 'join', payload: { code: room2.payload.code } });
    const errResp = await errP;
    check('旧房间号已失效(返回错误)', errResp.type === 'error', `payload=${errResp.payload}`);
    wsB2.close(); wsC.close();

    wsA.close(); wsB.close();
  } catch (e) {
    check(`流程中断: ${e.message}`, false);
    if (wsA) wsA.close();
  }

  // ========== 汇总 ==========
  console.log('\n========== 测试结果汇总 ==========');
  const fails = results.filter(r => !r.ok);
  if (fails.length === 0) {
    console.log(`🎉 全部 ${results.length} 项测试通过！联机功能正常！`);
  } else {
    console.log(`❌ ${fails.length}/${results.length} 项测试失败:`);
    fails.forEach(f => console.log(`   - ${f.name}`));
  }

  server.kill();
  process.exit(fails.length === 0 ? 0 : 1);
})();
