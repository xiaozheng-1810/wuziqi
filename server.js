/**
 * 五子棋局域网联机房间服务器
 * 依赖: npm install ws
 * 启动: node server.js [port]
 *
 * 使用方法:
 *   1. 在控制台运行: node server.js
 *   2. 控制台会显示 "服务器已启动: ws://0.0.0.0:8888"
 *   3. 如果显示 "端口 8888 已被占用"，说明端口被其他程序使用了，换一个端口:
 *      node server.js 9999
 */
const { WebSocketServer } = require('ws');

const PORT = parseInt(process.argv[2] || '8888', 10);

// 创建服务器 (端口被占时由 startServer 自动重试, 无需手动干预)
function createServer(port) {
  const server = new WebSocketServer({ port });
  server.on('listening', () => {
    const addr = server.address();
    console.log(`\n===== 五子棋联机服务器已启动 =====`);
    console.log(`  监听地址: ws://0.0.0.0:${addr.port}`);
    console.log(`  请让对手机器在浏览器打开 index.html`);
    console.log(`  输入本机的局域网 IP 和端口号: ${addr.port}`);
    console.log(`  Windows 查看本机 IP: ipconfig`);
    console.log(`===================================\n`);
  });
  server.on('connection', onConnection);
  return server;
}

const rooms = new Map();

function genCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s;
  // 保证房间号不重复 (防撞码)
  do {
    s = '';
    for (let i = 0; i < 4; i++) s += chars[Math.floor(Math.random() * chars.length)];
  } while (rooms.has(s));
  return s;
}

function safeSend(ws, msg) {
  if (ws && ws.readyState === 1) {
    try { ws.send(JSON.stringify(msg)); }
    catch (e) { console.error('[send error]', e.message); }
  }
}

function broadcast(code, msg) {
  const room = rooms.get(code);
  if (!room) return;
  if (room.host && room.host.readyState === 1) safeSend(room.host, msg);
  if (room.guest && room.guest.readyState === 1) safeSend(room.guest, msg);
}

function removeRoom(code) {
  console.log(`[room] 房间 ${code} 已清理`);
  rooms.delete(code);
}

function initBoard() {
  return new Array(15 * 15).fill(0);
}

function findRoom(client) {
  for (const [code, room] of rooms) {
    if (room.host === client || room.guest === client) return { code, room };
  }
  return null;
}

function onConnection(ws) {
  console.log(`[conn] 新连接: ${ws._socket.remoteAddress}:${ws._socket.remotePort}`);
  let inRoom = null;
  let myColor = 0;

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch {
      console.log('[parse error] 收到无效消息');
      return;
    }
    const { type, payload } = msg;

    if (type === 'list_rooms') {
      const list = [];
      for (const [code, room] of rooms) {
        if (!room.guest) list.push(code);
      }
      safeSend(ws, { type: 'room_list', payload: list });
      return;
    }

    // 已在房间时禁止重复创建/加入, 防止残留垃圾房间或把自己变成坏状态
    if ((type === 'create' || type === 'join') && inRoom) {
      safeSend(ws, { type: 'error', payload: '你已经在房间里，请先返回大厅' });
      return;
    }

    if (type === 'create') {
      const code = genCode();
      const room = {
        host: ws,
        guest: null,
        board: initBoard(),
        turn: 1,
        lastMove: null,
        gameOver: false,
        winner: null,
      };
      rooms.set(code, room);
      inRoom = code;
      myColor = 1;
      console.log(`[room] 房间 ${code} 已创建 (主机)`);
      safeSend(ws, { type: 'room_created', payload: { code, color: 1 } });
      return;
    }

    if (type === 'join') {
      const code = (payload && payload.code) || '';
      if (!code || !rooms.has(code)) {
        console.log(`[join] 房间 ${code} 不存在`);
        safeSend(ws, { type: 'error', payload: '房间不存在，请检查房间代码' });
        return;
      }
      const room = rooms.get(code);
      if (room.guest) {
        console.log(`[join] 房间 ${code} 已满`);
        safeSend(ws, { type: 'error', payload: '房间已满，换一个房间' });
        return;
      }
      room.guest = ws;
      inRoom = code;
      myColor = 2;
      console.log(`[room] 玩家加入房间 ${code} (对手)`);
      safeSend(ws, { type: 'joined', payload: { code, color: 2 } });
      broadcast(code, { type: 'opponent_ready', payload: { color: 2 } });
      return;
    }

    if (type === 'ping') {
      safeSend(ws, { type: 'pong' });
      return;
    }

    if (!inRoom || !rooms.has(inRoom)) {
      console.log(`[msg] 玩家不在房间中, type=${type}`);
      return;
    }
    const room = rooms.get(inRoom);

    // 重新开局: 重置棋盘并同步双方 (必须放在 gameOver 检查之前, 否则棋局结束后无法重启)
    if (type === 'reset') {
      room.board = initBoard();
      room.turn = 1;
      room.lastMove = null;
      room.gameOver = false;
      room.winner = null;
      console.log(`[room] 房间 ${inRoom} 重新开局`);
      broadcast(inRoom, { type: 'reset' });
      return;
    }

    // 重置比分: 同步双方
    if (type === 'reset_scores') {
      broadcast(inRoom, { type: 'reset_scores' });
      return;
    }

    if (room.gameOver) return;

    if (type === 'move') {
      const { r, c } = payload;
      const idx = r * 15 + c;
      if (boardOccupied(room.board, r, c) || room.turn !== myColor) return;
      room.board[idx] = myColor;
      room.lastMove = { r, c };
      room.turn = room.turn === 1 ? 2 : 1;

      const winCells = checkWin(room.board, r, c, myColor);
      const full = room.board.every(v => v !== 0);

      const msgData = { type: 'move', payload: { r, c, color: myColor } };
      if (winCells) {
        room.gameOver = true;
        room.winner = myColor;
        msgData.payload.winCells = winCells;
        msgData.payload.winner = myColor;
        console.log(`[room] 房间 ${inRoom}: ${myColor===1?'黑':'白'}获胜`);
      } else if (full) {
        room.gameOver = true;
        room.winner = 0;
        msgData.payload.winner = 0;
        console.log(`[room] 房间 ${inRoom}: 平局`);
      }
      broadcast(inRoom, msgData);
      return;
    }
  });

  ws.on('close', () => {
    console.log(`[close] 连接断开`);
    if (inRoom) {
      const room = rooms.get(inRoom);
      if (room) {
        // 任一玩家离开即关闭房间, 避免留下只有单人可加的"半死房间"
        const peer = (room.host === ws) ? room.guest : room.host;
        removeRoom(inRoom);
        console.log(`[room] 房间 ${inRoom} 因玩家离开已关闭`);
        if (peer && peer.readyState === 1) {
          safeSend(peer, { type: 'opponent_left', payload: { roomClosed: true } });
        }
      }
    }
  });

  ws.on('error', (err) => {
    console.log(`[ws error] ${err.message}`);
  });
}

function boardOccupied(board, r, c) {
  return board[r * 15 + c] !== 0;
}

function checkWin(board, r, c, color) {
  const dirs = [[0, 1], [1, 0], [1, 1], [1, -1]];
  for (const [dr, dc] of dirs) {
    const cells = [{ r, c }];
    let nr = r + dr, nc = c + dc;
    while (nr >= 0 && nr < 15 && nc >= 0 && nc < 15 && board[nr * 15 + nc] === color) {
      cells.push({ r: nr, c: nc }); nr += dr; nc += dc;
    }
    nr = r - dr; nc = c - dc;
    while (nr >= 0 && nr < 15 && nc >= 0 && nc < 15 && board[nr * 15 + nc] === color) {
      cells.push({ r: nr, c: nc }); nr -= dr; nc -= dc;
    }
    if (cells.length >= 5) return cells;
  }
  return null;
}

function startServer(port, attempts) {
  const server = createServer(port);
  server.on('error', function onErr(err) {
    if (err.code === 'EADDRINUSE' && attempts > 0) {
      console.log(`[PORT] 端口 ${port} 仍被占用, 1 秒后自动重试 (剩余 ${attempts} 次)...`);
      try { server.close(); } catch (e) {}
      setTimeout(() => startServer(port, attempts - 1), 1000);
    } else {
      console.error(`\n❌ 服务器启动失败: ${err.message}`);
      if (err.code === 'EADDRINUSE') {
        console.error(`   端口 ${port} 已被占用。`);
        console.error(`   请关闭占用程序后重试, 或换端口: node server.js 9999`);
      }
      process.exit(1);
    }
  });
}

startServer(PORT, 5);
